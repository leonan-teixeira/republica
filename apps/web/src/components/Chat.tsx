import { useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../useGame";

interface Props {
  messages: ChatMessage[];
  participantId: string;
  onSend: (text: string) => Promise<boolean>;
}

/** Conversa entre jogadores. Não é fato do jogo: não gera aprovação nem efeito. */
export function Chat({ messages, participantId, onSend }: Props) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const submit = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    try {
      if (await onSend(value)) setText("");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card chat">
      <h2>Conversa</h2>
      <ul className="chat-list" ref={listRef} aria-live="polite">
        {messages.length === 0 && <li className="muted small">Ninguém falou ainda. O chat funciona mesmo com o jogo pausado.</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.participantId === participantId ? "mine" : undefined}>
            <strong>{m.participantId === participantId ? "Você" : m.displayName}</strong>
            <span>{m.text}</span>
          </li>
        ))}
      </ul>
      <form
        className="row chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input value={text} maxLength={280} placeholder="Escreva uma mensagem" aria-label="Mensagem" onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={sending || text.trim() === ""}>
          Enviar
        </button>
      </form>
    </section>
  );
}
