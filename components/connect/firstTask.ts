"use client";

import { useCallback, useEffect, useState } from "react";
import { buildAgentOnboardingPrompt } from "@/lib/chartroom";
import { fetchCurrentPrompts } from "@/lib/promptRegistry";

/** False where the browser refuses, or has no clipboard to write to. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The words that send an agent to its first task: undefined while they are fetched, null when they cannot be read. */
export function useFirstTask(wanted = true) {
  const [words, setWords] = useState<string | null>();
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    void fetchCurrentPrompts().then((prompts) => { if (!gone) setWords(buildAgentOnboardingPrompt(prompts)); });
    return () => { gone = true; };
  }, [wanted]);
  const copy = useCallback(async () => !!words && copyText(words), [words]);
  return { words, copy };
}
