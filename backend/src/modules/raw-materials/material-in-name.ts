import { matchStatedMaterial, type StatedCandidate } from './stated-material';

interface Cue {
  words: RegExp;
  say: string;
  kind: RegExp;
}

const CUES: readonly Cue[] = [
  { words: /^(al|aly|alu|alum|aluminum|aluminium)$/i, say: 'AL', kind: /^alumin/i },
  { words: /^(ss|sst|cres|stainless)$/i, say: 'SS', kind: /stainless/i },
  { words: /^(stl|steel)$/i, say: 'STEEL', kind: /steel/i },
  { words: /^(ti|titanium)$/i, say: 'TI', kind: /titan/i },
  { words: /^brass$/i, say: 'BRASS', kind: /brass/i },
  { words: /^bronze$/i, say: 'BRONZE', kind: /bronze/i },
  { words: /^(cu|copper)$/i, say: 'CU', kind: /copper|brass|bronze/i },
];

const DESIGNATION =
  /^(\d{3,4}[a-z]{0,2}|\d{1,2}-\d{1,2}ph|\d{1,2}al-?\d{1,2}v)(-[th]\d{1,4})?$/i;
const FUSED = /^(al|alu|ss|ti)-?(\d{3,4}[a-z]{0,2}|\d{1,2}al-?\d{1,2}v)(-[th]\d{1,4})?$/i;

export interface StatedInName {
  stated: string;
  kind: RegExp;
}

export function materialStatedInName(name: string): StatedInName | null {
  const words = name
    .split(/[\s_]+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''))
    .filter(Boolean);
  const cueOf = (word: string): Cue | undefined => CUES.find((c) => c.words.test(word));
  for (const [i, word] of words.entries()) {
    const fused = FUSED.exec(word);
    const fusedCue = fused?.[1] ? cueOf(fused[1]) : undefined;
    if (fused?.[1] && fusedCue)
      return {
        stated: `${fusedCue.say} ${word.slice(fused[1].length).replace(/^-/, '')}`,
        kind: fusedCue.kind,
      };
    const cue = cueOf(word);
    if (!cue) continue;
    let j = i + 1;
    while (j < words.length && j <= i + 2 && cueOf(words[j] ?? '')) j++;
    const designation = words[j];
    if (designation && DESIGNATION.test(designation))
      return { stated: `${cue.say} ${designation}`, kind: cue.kind };
  }
  return null;
}

export function materialFromName<T extends StatedCandidate>(
  name: string,
  metals: readonly T[],
): { material: T; stated: string } | null {
  const named = materialStatedInName(name);
  if (!named) return null;
  const { material } = matchStatedMaterial(named.stated, metals, []);
  return material && named.kind.test(material.materialType ?? '')
    ? { material, stated: named.stated }
    : null;
}
