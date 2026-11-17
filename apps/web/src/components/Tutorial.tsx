import { useMemo, useState } from "react";
import { nextHint, type HintContext } from "../lib/tutorial";

const KEY = "republica.tutorial.dismissed";

function load(): Set<string> {
  try {
    const raw = localStorage.getItem(KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function save(s: Set<string>) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...s]));
  } catch {
    /* sem armazenamento: a dica só volta a aparecer depois de recarregar */
  }
}

/** Dica contextual: uma por vez, dispensável. Funciona sem armazenamento. */
export function Tutorial({ context }: { context: HintContext }) {
  const [dismissed, setDismissed] = useState<Set<string>>(load);
  const hint = useMemo(() => nextHint(context, dismissed), [context, dismissed]);
  if (!hint) return null;
  return (
    <div className="banner tutorial" role="note">
      <p>
        <strong>Dica:</strong> {hint.text}
      </p>
      <button
        onClick={() => {
          const next = new Set(dismissed).add(hint.id);
          setDismissed(next);
          save(next);
        }}
      >
        Entendi
      </button>
    </div>
  );
}
