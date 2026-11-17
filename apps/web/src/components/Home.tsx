import { useState, type FormEvent } from "react";

interface Props {
  connecting: boolean;
  onCreate: (displayName: string) => Promise<boolean>;
  onJoin: (code: string, displayName: string) => Promise<boolean>;
}

export function Home({ connecting, onCreate, onJoin }: Props) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const nameOk = name.trim().length > 0;
  const disabled = busy || connecting || !nameOk;

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if (!disabled && code.trim()) void run(() => onJoin(code, name));
  };

  return (
    <main className="home">
      <h1>República</h1>
      <p className="lead">
        Um jogo de tabuleiro político para 4 a 6 pessoas. Todos agem ao mesmo tempo, o calendário não para e
        cada decisão deixa marcas.
      </p>

      <section className="card">
        <label htmlFor="name">Seu nome</label>
        <input
          id="name"
          value={name}
          maxLength={24}
          autoComplete="nickname"
          placeholder="Como os outros vão te ver"
          onChange={(e) => setName(e.target.value)}
        />

        <button className="primary" disabled={disabled} onClick={() => void run(() => onCreate(name))}>
          Criar sala
        </button>

        <div className="divider">ou entre com um código</div>

        <form onSubmit={submitJoin} className="row">
          <input
            aria-label="Código da sala"
            value={code}
            maxLength={8}
            autoCapitalize="characters"
            placeholder="Código"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button type="submit" disabled={disabled || !code.trim()}>
            Entrar
          </button>
        </form>
        {connecting && <p className="muted">Conectando ao servidor…</p>}
      </section>
    </main>
  );
}
