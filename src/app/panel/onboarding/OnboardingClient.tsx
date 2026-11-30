"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EvaluacionStepper } from "@/components/EvaluacionStepper";
import { completarOnboardingGlobalAction, omitirOnboardingGlobalAction } from "@/lib/actions";
import type { QuizQuestion } from "@/lib/capacitacionQuiz";

export type ProductoLink = {
  id: string;
  nombre: string;
  descripcion: string;
  dominio: string;
  link: string;
};

const GRADIENTES: Record<string, string> = {
  agendaonline: "linear-gradient(160deg,#1E3AA8 40%,#6A6DC7 100%)",
  nume: "linear-gradient(160deg,#0E6BA0 35%,#B3A6E2 100%)",
};
const GRADIENTE_DEFAULT = "linear-gradient(160deg,#152C86 40%,#3B4FB8 100%)";

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // sin permiso de portapapeles: el link queda visible para copiarlo a mano
    }
  }

  return (
    <button type="button" onClick={copy} className="wm-copy" data-copied={copied}>
      {copied ? "¡Copiado!" : "Copiar"}
    </button>
  );
}

export function WelcomeModal({ links, comisionTotal, onGo, onVideo, going }: {
  links: ProductoLink[];
  comisionTotal: string;
  onGo: () => void;
  onVideo: () => void;
  going: boolean;
}) {
  return (
    <div className="wm-overlay">
      <style>{`
        .wm-overlay {
          position: fixed; inset: 0; z-index: 9999;
          display: flex; align-items: center; justify-content: center;
          padding: 16px;
          background: rgba(13,24,74,0.66);
          backdrop-filter: blur(8px);
          font-family: var(--font-figtree, 'Open Sans', system-ui, sans-serif);
          animation: wm-fade .25s ease-out;
        }
        .wm-card {
          width: 100%; max-width: 560px;
          max-height: calc(100dvh - 32px); overflow-y: auto;
          background: #fff; border-radius: 28px;
          box-shadow: 0 30px 90px rgba(13,24,74,0.5);
          animation: wm-pop .45s cubic-bezier(.2,.9,.3,1.15);
        }
        .wm-hero {
          position: relative; overflow: hidden;
          background: #1E3AA8; color: #fff;
          padding: 34px 32px 58px;
          border-radius: 28px 28px 0 0;
        }
        .wm-hero::before, .wm-hero::after {
          content: ""; position: absolute; border-radius: 50%; pointer-events: none;
        }
        .wm-hero::before {
          width: 300px; height: 300px; top: -150px; right: -90px;
          background: radial-gradient(circle, rgba(179,166,226,0.55), rgba(179,166,226,0) 70%);
        }
        .wm-hero::after {
          width: 220px; height: 220px; bottom: -120px; left: -70px;
          background: radial-gradient(circle, rgba(231,207,224,0.35), rgba(231,207,224,0) 70%);
        }
        .wm-wave { position: absolute; left: 0; right: 0; bottom: -1px; width: 100%; height: 34px; display: block; }
        .wm-eyebrow {
          position: relative; display: inline-block;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 11.5px; letter-spacing: 0.12em; text-transform: uppercase;
          color: #E7CFE0;
          border: 1px solid rgba(231,207,224,0.4); border-radius: 999px;
          padding: 5px 12px;
        }
        .wm-title {
          position: relative; margin: 16px 0 0;
          font-size: 30px; line-height: 1.1; font-weight: 800; letter-spacing: -0.03em;
        }
        .wm-sub {
          position: relative; margin: 10px 0 0; max-width: 420px;
          font-size: 15px; line-height: 1.5; color: rgba(255,255,255,0.8);
        }
        .wm-prize {
          position: relative; margin-top: 20px;
          display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px;
        }
        .wm-amount {
          font-size: 56px; line-height: 1; font-weight: 900; letter-spacing: -0.04em;
          color: #E7CFE0;
          animation: wm-glow 2.8s ease-in-out infinite;
        }
        .wm-amount-label { font-size: 15px; font-weight: 600; color: #fff; }
        .wm-body { padding: 6px 24px 24px; }
        .wm-products { display: flex; flex-direction: column; gap: 12px; }
        .wm-product {
          display: flex; gap: 14px;
          border: 1px solid #E4E6F2; border-radius: 18px; padding: 14px;
          background: #F6F6FA;
        }
        .wm-badge {
          flex-shrink: 0; width: 46px; height: 46px; border-radius: 14px;
          display: flex; align-items: center; justify-content: center;
          color: #fff; font-size: 22px; font-weight: 800;
        }
        .wm-product-main { min-width: 0; flex: 1; }
        .wm-name { font-size: 16.5px; font-weight: 800; letter-spacing: -0.02em; color: #132A6E; }
        .wm-desc { margin: 3px 0 10px; font-size: 13.5px; line-height: 1.45; color: #5B6577; }
        .wm-link {
          display: flex; align-items: center; gap: 8px;
          background: #fff; border: 1px dashed #B3A6E2; border-radius: 12px;
          padding: 5px 5px 5px 12px;
        }
        .wm-url {
          flex: 1; min-width: 0;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          font-family: var(--font-mono, ui-monospace, monospace);
          font-size: 12px; color: #1E3AA8;
        }
        .wm-copy {
          flex-shrink: 0; border: 0; cursor: pointer;
          border-radius: 9px; padding: 8px 14px;
          font: inherit; font-size: 12.5px; font-weight: 700;
          background: #1E3AA8; color: #fff;
          transition: background .2s;
        }
        .wm-copy:hover { background: #152C86; }
        .wm-copy[data-copied="true"] { background: #1B9462; }
        .wm-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
        .wm-btn {
          flex: 1 1 210px; cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 8px;
          border-radius: 999px; padding: 14px 20px;
          font: inherit; font-size: 14.5px; font-weight: 700;
          transition: background .2s, transform .15s;
        }
        .wm-btn:disabled { opacity: .65; cursor: default; }
        .wm-btn:not(:disabled):hover { transform: translateY(-1px); }
        .wm-btn-ghost { background: #fff; color: #1E3AA8; border: 1.5px solid #C9CEEA; }
        .wm-btn-ghost:not(:disabled):hover { background: #F6F6FA; }
        .wm-btn-primary { background: #1E3AA8; color: #fff; border: 1.5px solid #1E3AA8; box-shadow: 0 10px 24px rgba(30,58,168,0.3); }
        .wm-btn-primary:not(:disabled):hover { background: #152C86; }
        @keyframes wm-fade { from { opacity: 0; } }
        @keyframes wm-pop { from { opacity: 0; transform: translateY(24px) scale(.96); } }
        @keyframes wm-glow {
          0%, 100% { text-shadow: 0 0 0 rgba(231,207,224,0); }
          50% { text-shadow: 0 0 28px rgba(231,207,224,0.55); }
        }
        @media (max-width: 480px) {
          .wm-hero { padding: 28px 22px 52px; }
          .wm-title { font-size: 25px; }
          .wm-amount { font-size: 46px; }
          .wm-body { padding: 4px 16px 18px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .wm-overlay, .wm-card, .wm-amount { animation: none; }
          .wm-btn { transition: none; }
        }
      `}</style>

      <div className="wm-card" role="dialog" aria-modal="true" aria-labelledby="wm-title">
        <div className="wm-hero">
          <span className="wm-eyebrow">Bienvenido a glob.ar</span>
          <h2 id="wm-title" className="wm-title">Estos son tus links de reventa</h2>
          <p className="wm-sub">
            Publicá los productos en tus redes o estados. Ofrecelo a conocidos. Si alguien se suscribe con tu link, tenés
          </p>
          <div className="wm-prize">
            <span className="wm-amount">{comisionTotal}</span>
            <span className="wm-amount-label">de comisión por cada venta</span>
          </div>
          <svg className="wm-wave" viewBox="0 0 560 34" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 18 C 90 40, 180 0, 290 16 S 480 34, 560 10 V34 H0 Z" fill="#fff" />
          </svg>
        </div>

        <div className="wm-body">
          <div className="wm-products">
            {links.map((p) => (
              <div key={p.id} className="wm-product">
                <div className="wm-badge" style={{ background: GRADIENTES[p.nombre.toLowerCase()] ?? GRADIENTE_DEFAULT }}>
                  {p.nombre[0]?.toLowerCase()}
                </div>
                <div className="wm-product-main">
                  <div className="wm-name">{p.nombre}</div>
                  <p className="wm-desc">{p.descripcion || p.dominio}</p>
                  <div className="wm-link">
                    <span className="wm-url">{p.link}</span>
                    <CopyBtn text={p.link} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="wm-actions">
            <button type="button" className="wm-btn wm-btn-ghost" onClick={onVideo} disabled={going}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M4 2.5v11l9-5.5-9-5.5z" />
              </svg>
              Ver el video de bienvenida
            </button>
            <button type="button" className="wm-btn wm-btn-primary" onClick={onGo} disabled={going}>
              {going ? "Entrando…" : "Ir al panel de control"}
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function OnboardingClient({
  quiz,
  links,
  comisionTotal,
}: {
  quiz: QuizQuestion[];
  links: ProductoLink[];
  comisionTotal: string;
}) {
  const router = useRouter();
  const [showWelcome, setShowWelcome] = useState(true);
  const [going, setGoing] = useState(false);

  async function irAlPanel() {
    setGoing(true);
    try {
      await omitirOnboardingGlobalAction();
      router.push("/panel");
    } catch {
      setGoing(false);
    }
  }

  return (
    <>
      {showWelcome && (
        <WelcomeModal
          links={links}
          comisionTotal={comisionTotal}
          onGo={irAlPanel}
          onVideo={() => setShowWelcome(false)}
          going={going}
        />
      )}
      <EvaluacionStepper
        videoUrl="/capacitacion/onboarding.mp4"
        quiz={quiz}
        onSubmit={completarOnboardingGlobalAction}
        successTitle="¡Listo, ya sos parte de glob.ar!"
        successBody={
          <>
            Ya podés compartir tus links de todos los productos desde tu panel.
            <br />
            <button
              onClick={() => router.push("/panel/productos")}
              className="mt-4 font-semibold text-[13.5px] bg-[#0C2A45] text-white border-0 rounded-xl px-5 py-2.5 cursor-pointer"
            >
              Ir a mi panel
            </button>
          </>
        }
      />
    </>
  );
}
