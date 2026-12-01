<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { user, authReady } from '$lib/stores/auth';
  import { chats, chatsLoading, streaming, initChats, sendMessage, retryReply, deleteChat } from '$lib/stores/chats';
  import { canChat } from '$lib/chat';
  import { renderReply } from '$lib/chat/renderReply';
  import { navColorClasses } from '$lib/theme';
  import { showError } from '$lib/stores/toast';
  import Spinner from '$lib/components/shared/Spinner.svelte';

  let activeId: string | null = null;
  let draft = '';
  let bottom: HTMLElement;

  $: allowed = canChat($user?.uid);
  $: if ($authReady && $user && !allowed) goto('/');

  onMount(() => {
    let unsub = () => {};
    const unsubUser = user.subscribe((u) => {
      unsub();
      unsub = u && canChat(u.uid) ? initChats(u.uid) : () => {};
    });
    return () => {
      unsubUser();
      unsub();
    };
  });

  $: chat = $chats.find((c) => c.id === activeId);
  $: live = $streaming && $streaming.chatId === activeId ? $streaming : null;
  $: unanswered = !$streaming && chat?.messages.at(-1)?.role === 'user' ? chat : null;

  async function scrollDown() {
    await tick();
    bottom?.scrollIntoView({ block: 'end' });
  }
  $: if (chat?.messages.length || live) scrollDown();

  function send() {
    const text = draft.trim();
    if (!text || !$user || $streaming) return;
    activeId = sendMessage($user, activeId, text);
    draft = '';
  }

  function onKeydown(e: KeyboardEvent) {
    // isComposing: Enter that confirms a Vietnamese IME word must not send.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  }

  // "Click again to confirm" delete pattern — arms for 3s, then auto-reverts.
  let confirmingId: string | null = null;
  let confirmTimeout: ReturnType<typeof setTimeout> | null = null;

  function handleDelete(id: string) {
    if (confirmTimeout) clearTimeout(confirmTimeout);
    if (confirmingId === id) {
      confirmingId = null;
      deleteChat($user?.uid ?? '', id).catch(() => showError());
      return;
    }
    confirmingId = id;
    confirmTimeout = setTimeout(() => { confirmingId = null; }, 3000);
  }

  // Wide tables and code scroll inside the message instead of widening the page.
  const proseClasses =
    'prose prose-sm prose-neutral dark:prose-invert max-w-none min-w-0 break-words text-gb-light-fg dark:text-gb-fg [&>:first-child]:mt-0 [&>:last-child]:mb-0 [&_:is(h1,h2,h3,h4,h5,h6,th,code,pre,blockquote)]:text-inherit [&_:is(hr,thead,tr,blockquote)]:border-gb-gray [&_h1]:text-lg [&_h2]:text-base [&_li]:marker:text-current [&_pre]:bg-gb-light-bg2 dark:[&_pre]:bg-gb-bg1 [&_table]:block [&_table]:overflow-x-auto [&_strong]:text-gb-light-orange dark:[&_strong]:text-gb-orange [&_a]:text-gb-light-blue dark:[&_a]:text-gb-blue';
</script>

{#if allowed}
  <div class="p-4 md:p-8 max-w-2xl mx-auto flex flex-col gap-4">
    <div class="flex items-center justify-between gap-3">
      <h1 class="text-2xl font-bold {navColorClasses('/chat')}">Coach</h1>
      {#if activeId}
        <button
          type="button"
          on:click={() => (activeId = null)}
          class="text-sm px-3 py-2 text-gb-light-blue dark:text-gb-blue bg-gb-light-bg2 dark:bg-gb-bg2 hover:opacity-90 transition"
        >All chats</button>
      {/if}
    </div>

    {#if $chatsLoading}
      <Spinner />
    {:else if activeId}
      <div class="flex flex-col gap-3" aria-live="polite">
        {#each chat?.messages ?? [] as m}
          {#if m.role === 'user'}
            <div class="self-end max-w-[85%] px-3 py-2 bg-gb-light-bg2 dark:bg-gb-bg2"><div class={proseClasses}>{@html renderReply(m.content)}</div></div>
          {:else}
            <div class={proseClasses}>{@html renderReply(m.content)}</div>
          {/if}
        {/each}
        {#if live}
          {#if live.text}
            <div class={proseClasses}>{@html renderReply(live.text)}</div>
          {:else}
            <p class="text-sm italic text-gb-light-fg3 dark:text-gb-fg3">Reading your log…</p>
          {/if}
        {:else if unanswered}
          <button
            type="button"
            on:click={() => $user && unanswered && retryReply($user, unanswered)}
            class="self-start text-sm px-3 py-2 border border-gb-light-red dark:border-gb-red text-gb-light-red dark:text-gb-red"
          >No reply yet — retry</button>
        {/if}
      </div>
    {:else}
      {#each $chats as c (c.id)}
        <div class="flex items-stretch bg-gb-light-bg1 dark:bg-gb-bg1 border border-gb-light-bg2 dark:border-gb-bg2">
          <button type="button" on:click={() => (activeId = c.id)} class="flex-1 min-w-0 px-4 py-3 text-left hover:bg-gb-light-bg2 dark:hover:bg-gb-bg2 transition">
            <span class="block truncate text-sm text-gb-light-fg dark:text-gb-fg">{c.title}</span>
            <span class="text-xs text-gb-light-fg3 dark:text-gb-fg3">{new Date(c.updatedAt).toLocaleDateString()}</span>
          </button>
          <button
            type="button"
            on:click={() => handleDelete(c.id)}
            class="px-3 text-xs {confirmingId === c.id ? 'text-white bg-gb-light-red dark:bg-gb-red' : 'text-gb-light-red dark:text-gb-red'}"
          >{confirmingId === c.id ? 'Confirm?' : 'Delete'}</button>
        </div>
      {:else}
        <p class="text-sm italic text-gb-light-fg3 dark:text-gb-fg3">No chats yet. Ask about your training below.</p>
      {/each}
    {/if}

    <form on:submit|preventDefault={send} class="sticky bottom-16 md:bottom-0 flex gap-2 py-2 bg-gb-light-bg dark:bg-gb-bg">
      <textarea
        bind:value={draft}
        on:keydown={onKeydown}
        rows="2"
        aria-label="Message to the coach"
        placeholder={activeId ? 'Reply…' : 'Start a new chat…'}
        class="flex-1 min-w-0 resize-none text-base p-2 bg-gb-light-bg2 dark:bg-gb-bg2 text-gb-light-fg dark:text-gb-fg border border-gb-light-bg3 dark:border-gb-bg3 focus:outline-none focus:border-gb-light-blue dark:focus:border-gb-blue"
      ></textarea>
      <button
        type="submit"
        disabled={!draft.trim() || !!$streaming}
        class="px-4 text-sm font-semibold bg-gb-light-green dark:bg-gb-green text-gb-light-bg dark:text-gb-bg disabled:opacity-50"
      >Send</button>
    </form>
    <div bind:this={bottom}></div>
  </div>
{/if}
