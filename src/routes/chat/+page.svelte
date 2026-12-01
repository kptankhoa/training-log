<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { user, authReady } from '$lib/stores/auth';
  import { chats, chatsLoading, streaming, initChats, sendMessage, retryReply, deleteChat } from '$lib/stores/chats';
  import { canChat, coachLog } from '$lib/chat';
  import { renderReply } from '$lib/chat/renderReply';
  import { icons, navColorClasses } from '$lib/theme';
  import { showError } from '$lib/stores/toast';
  import Spinner from '$lib/components/shared/Spinner.svelte';

  let activeId: string | null = null;
  let draft = '';
  let list: HTMLElement;
  let box: HTMLTextAreaElement;

  $: allowed = canChat($user?.uid);
  $: if ($authReady && $user && !allowed) goto('/');

  onMount(() => {
    let unsub = () => {};
    const unsubUser = user.subscribe((u) => {
      unsub();
      unsub = u && canChat(u.uid) ? initChats(u.uid) : () => {};
      if (u && canChat(u.uid)) loadLogTime('GET').catch(() => {}); // offline: the time just isn't shown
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
    if (list) list.scrollTop = list.scrollHeight;
  }
  $: if (chat?.messages.length || live) scrollDown();

  // Export time of the log the coach answers from: null = never fetched, undefined = not known.
  let logTime: string | null | undefined;
  let fetching = false;

  async function loadLogTime(method: 'GET' | 'POST') {
    if ($user) logTime = await coachLog(method, await $user.getIdToken());
  }

  async function fetchLog() {
    fetching = true;
    try {
      await loadLogTime('POST');
    } catch (e) {
      showError(e instanceof TypeError ? 'The coach is offline — check your connection.' : (e as Error).message);
    } finally {
      fetching = false;
    }
  }

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function send() {
    const text = draft.trim();
    if (!text || !$user || $streaming || fetching) return;
    activeId = sendMessage($user, activeId, text);
    draft = '';
  }

  async function fitBox() {
    await tick();
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }
  $: if (draft !== undefined) fitBox();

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
  <!-- 5rem: the layout's bottom padding, which holds the mobile tab bar. Only the messages scroll. -->
  <div class="h-[calc(100dvh-5rem)] md:h-dvh flex flex-col">
    <div class="w-full max-w-2xl mx-auto px-4 md:px-8 pt-4 md:pt-8 pb-3 flex items-center justify-between gap-3">
      <h1 class="text-2xl font-bold {navColorClasses('/chat')}">Coach</h1>
      {#if activeId}
        <button
          type="button"
          on:click={() => (activeId = null)}
          class="text-sm px-3 py-2 text-gb-light-blue dark:text-gb-blue bg-gb-light-bg2 dark:bg-gb-bg2 hover:opacity-90 transition"
        >All chats</button>
      {/if}
    </div>

    <div bind:this={list} class="flex-1 min-h-0 overflow-y-auto overscroll-contain">
      <div class="max-w-2xl mx-auto px-4 md:px-8 pb-4 flex flex-col gap-4">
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
                <p class="text-sm italic text-gb-light-fg3 dark:text-gb-fg3">Thinking…</p>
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

      </div>
    </div>

    <form on:submit|preventDefault={send} class="w-full max-w-2xl mx-auto px-4 md:px-8 pt-1 pb-1 md:pb-8">
      <div class="flex flex-col bg-gb-light-bg1 dark:bg-gb-bg1 border border-gb-light-bg2 dark:border-gb-bg3 focus-within:border-gb-light-blue dark:focus-within:border-gb-blue transition-colors">
        <textarea
          bind:this={box}
          bind:value={draft}
          on:keydown={onKeydown}
          rows="1"
          aria-label="Message to the coach"
          placeholder={activeId ? 'Reply…' : 'Ask your coach…'}
          class="w-full max-h-40 resize-none text-base px-3 pt-3 pb-1 bg-transparent text-gb-light-fg dark:text-gb-fg placeholder:text-gb-light-gray dark:placeholder:text-gb-gray focus:outline-none"
        ></textarea>
        <div class="flex items-center gap-3 p-2 pt-0 pl-1">
          <button
            type="button"
            on:click={fetchLog}
            disabled={fetching}
            class="flex items-center gap-2 px-2 py-2.5 text-xs text-gb-light-blue dark:text-gb-blue hover:opacity-80 disabled:opacity-50 transition"
          >
            <span class={fetching ? 'animate-spin' : ''}>{@html icons.refresh}</span>
            {fetching ? 'Fetching…' : 'Fetch log'}
          </button>
          <span class="flex-1 min-w-0 truncate text-xs text-gb-light-fg3 dark:text-gb-fg3" aria-live="polite">
            {logTime ? formatTime(logTime) : logTime === null ? 'Not fetched yet' : ''}
          </span>
          <button
            type="submit"
            aria-label="Send"
            disabled={!draft.trim() || !!$streaming || fetching}
            class="shrink-0 w-10 h-10 flex items-center justify-center bg-gb-light-green dark:bg-gb-green text-gb-light-bg1 dark:text-gb-bg disabled:bg-gb-light-bg2 dark:disabled:bg-gb-bg2 disabled:text-gb-light-fg3 dark:disabled:text-gb-gray transition-colors"
          >{@html icons.arrowUp}</button>
        </div>
      </div>
    </form>
  </div>
{/if}
