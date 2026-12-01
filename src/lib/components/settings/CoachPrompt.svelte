<script lang="ts">
  import { onMount } from 'svelte';
  import { coachPrompt, coachPromptLoading, initCoachPrompt, saveCoachPrompt } from '$lib/stores/coachPrompt';
  import { showError } from '$lib/stores/toast';
  import MarkdownEditor from '$lib/components/shared/MarkdownEditor.svelte';
  import Spinner from '$lib/components/shared/Spinner.svelte';

  export let userId: string;

  let draft: string | null = null;
  let saving = false;

  onMount(() => initCoachPrompt(userId));

  $: if (!$coachPromptLoading && draft === null) draft = $coachPrompt;

  async function save() {
    if (draft === null || saving) return;
    saving = true;
    try {
      await saveCoachPrompt(userId, draft);
    } catch {
      showError();
    } finally {
      saving = false;
    }
  }
</script>

<section class="flex flex-col gap-3">
  <h2 class="text-gb-light-fg dark:text-gb-fg font-semibold border-b border-gb-light-bg2 dark:border-gb-bg2 pb-2">Coach prompt</h2>
  {#if draft === null}
    <Spinner size="w-5 h-5" />
  {:else}
    <MarkdownEditor bind:value={draft} placeholder="Your profile, goals, targets and how the coach should reply…" rows={10} />
    <button
      type="button"
      on:click={save}
      disabled={saving || draft === $coachPrompt}
      class="self-end bg-gb-light-green dark:bg-gb-green text-gb-light-bg dark:text-gb-bg font-semibold px-5 py-2 text-sm hover:opacity-90 transition disabled:opacity-60"
    >{saving ? 'Saving…' : 'Save'}</button>
  {/if}
</section>
