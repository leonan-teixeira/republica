import { useEffect, useState } from "react";
import { FEEDBACK_COMMENT_MAX, FEEDBACK_QUESTIONS } from "@republica/contracts";

export interface FeedbackApi {
  submit: (answers: Record<string, number>, comment: string) => Promise<boolean>;
  load: () => Promise<{ answers: Record<string, number>; comment: string } | null>;
}

interface Props {
  api: FeedbackApi;
  /** Aberto (fim da partida) ou recolhido (durante o jogo). */
  open?: boolean;
}

/** Questionário do teste com amigos: 6 perguntas rápidas e um comentário. Não mexe na partida. */
export function Feedback({ api, open = false }: Props) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "saved">("idle");

  useEffect(() => {
    let alive = true;
    void api.load().then((f) => {
      if (!alive || !f) return;
      setAnswers(f.answers);
      setComment(f.comment);
      setState("saved");
    });
    return () => {
      alive = false;
    };
  }, [api]);

  const answered = FEEDBACK_QUESTIONS.filter((q) => answers[q.id] !== undefined).length;
  const send = async () => {
    setState("sending");
    setState((await api.submit(answers, comment)) ? "saved" : "idle");
  };

  const body = (
    <>
      <p className="muted small">
        Ajuda a melhorar o jogo. Leva um minuto; responda só o que quiser. Só a equipe do teste vê as respostas, e dá para mudar depois.
      </p>
      <ol className="feedback">
        {FEEDBACK_QUESTIONS.map((q) => (
          <li key={q.id}>
            <p>{q.text}</p>
            <div className="choices" role="radiogroup" aria-label={q.text}>
              {q.options.map((label, i) => (
                <label key={label} className={answers[q.id] === i ? "choice on" : "choice"}>
                  <input
                    type="radio"
                    name={`fb-${q.id}`}
                    checked={answers[q.id] === i}
                    onChange={() => {
                      setAnswers((a) => ({ ...a, [q.id]: i }));
                      setState("idle");
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </li>
        ))}
      </ol>
      <label className="small">
        Algo confuso, chato ou que você gostou? (opcional)
        <textarea
          value={comment}
          maxLength={FEEDBACK_COMMENT_MAX}
          rows={3}
          onChange={(e) => {
            setComment(e.target.value);
            setState("idle");
          }}
        />
      </label>
      <div className="feedback-actions">
        <button className="primary" disabled={state === "sending" || (answered === 0 && comment.trim() === "")} onClick={() => void send()}>
          {state === "sending" ? "Enviando…" : state === "saved" ? "Respostas salvas ✔" : "Enviar respostas"}
        </button>
        <span className="muted small">
          {answered}/{FEEDBACK_QUESTIONS.length} respondidas
        </span>
      </div>
    </>
  );

  return (
    <section className="card">
      {open ? (
        <>
          <h2>Como foi o teste?</h2>
          {body}
        </>
      ) : (
        <details>
          <summary>
            <strong>Questionário do teste</strong> <span className="muted small">{state === "saved" ? "· respondido" : "· um minuto"}</span>
          </summary>
          {body}
        </details>
      )}
    </section>
  );
}
