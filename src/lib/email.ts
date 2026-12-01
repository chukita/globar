import { getConfiguracion } from "@/lib/configuracion";
import { fmtARS, DATOS_FISCALES } from "@/lib/constants";
import { getLinksRevendedor, type LinksRevendedor } from "@/lib/linksRevendedor";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
const SENDER = { name: "glob.ar", email: "notificaciones@glob.ar" };

function wrapHtml(title: string, bodyHtml: string): string {
  return `
    <div style="font-family: 'Open Sans', system-ui, sans-serif; max-width: 480px; margin: 0 auto; color: #0C2A45;">
      <div style="background: #0E6BA8; border-radius: 14px; padding: 18px 24px; margin-bottom: 20px;">
        <span style="font-weight: 800; font-size: 20px; color: #fff;">glob<span style="color:#7FB4DC">.ar</span></span>
      </div>
      <h2 style="font-size: 19px; margin: 0 0 12px;">${title}</h2>
      <div style="font-size: 14.5px; line-height: 1.6; color: #3F4A5A;">${bodyHtml}</div>
      <p style="font-size: 12px; color: #9AA3B2; margin-top: 28px;">glob.ar — programa de revendedores</p>
    </div>
  `;
}

/** Envío best-effort a la API transaccional de Brevo — nunca tira, solo loguea. */
export async function sendEmail({ to, toName, subject, html, replyTo }: { to: string; toName?: string; subject: string; html: string; replyTo?: string }) {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn("[email] BREVO_API_KEY no configurada, no se envía:", subject, "→", to);
    return;
  }
  try {
    const res = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey },
      body: JSON.stringify({
        sender: SENDER,
        replyTo: { email: replyTo || "hola@glob.ar" },
        to: [{ email: to, name: toName || to }],
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.error("[email] Brevo respondió", res.status, "para", to, text.slice(0, 500));
    }
  } catch (e) {
    console.error("[email] error enviando a", to, e instanceof Error ? e.message : e);
  }
}

/** Avisa a todos los destinatarios configurados en /admin/configuracion, si ese tipo de evento está habilitado. */
export async function notifyAdmins(subject: string, html: string, tipo: "revendedorNuevo" | "facturaSubida" | "liquidacionBloqueada") {
  const config = await getConfiguracion();

  const habilitado =
    tipo === "revendedorNuevo" ? config.notifRevendedorNuevo
    : tipo === "facturaSubida" ? config.notifFacturaSubida
    : config.notifLiquidacionBloqueada;
  if (!habilitado) return;

  const destinatarios = (config.notifAdminEmails ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);

  if (destinatarios.length === 0) {
    console.warn("[email] no hay destinatarios de admin configurados, no se avisa:", subject);
    return;
  }

  await Promise.all(destinatarios.map((to) => sendEmail({ to, subject, html })));
}

// Base del panel/admin para los botones de las notificaciones. En
// producción/self-hosted `AUTH_URL` es imprescindible (ver CLAUDE.md).
const PANEL_URL = process.env.AUTH_URL || "http://localhost:3000";

/** Botón azul centrado que lleva a una sección del panel o del admin. */
function ctaButton(label: string, path: string): string {
  return `<p style="text-align:center; margin: 22px 0 4px;">
    <a href="${PANEL_URL}${path}" style="display:inline-block; background:#0E6BA8; color:#fff; text-decoration:none; font-weight:700; font-size:14.5px; padding:12px 28px; border-radius:10px;">${label}</a>
  </p>`;
}

/** Bloque con los datos del receptor para la factura del revendedor. */
function datosFacturaHtml(monto: number): string {
  return `
    <table style="width:100%; border-collapse:collapse; background:#F7F8FA; border:1px solid #E9ECEF; border-radius:10px; margin:14px 0; font-size:13px;">
      <tr><td style="padding:8px 14px; color:#5B6577;">Tipo</td><td style="padding:8px 14px; font-weight:600;">${DATOS_FISCALES.tipoComprobante}</td></tr>
      <tr><td style="padding:8px 14px; color:#5B6577;">A nombre de</td><td style="padding:8px 14px; font-weight:600;">${DATOS_FISCALES.nombre}</td></tr>
      <tr><td style="padding:8px 14px; color:#5B6577;">CUIT</td><td style="padding:8px 14px; font-weight:600;">${DATOS_FISCALES.cuit}</td></tr>
      <tr><td style="padding:8px 14px; color:#5B6577;">Condición IVA</td><td style="padding:8px 14px; font-weight:600;">${DATOS_FISCALES.condicionIva}</td></tr>
      <tr><td style="padding:8px 14px; color:#5B6577;">Importe</td><td style="padding:8px 14px; font-weight:600;">${fmtARS(monto)} (monto exacto)</td></tr>
    </table>
    <p style="font-size:12px; color:#9AA3B2;">Al cargar el CUIT en ARCA, el nombre lo completa el sistema. "${DATOS_FISCALES.nombreComercial}" es el nombre comercial.</p>
  `;
}

export function emailComisionGenerada(monto: number, numeroCuota: number, comisionMeses: number) {
  return {
    subject: "Se generó una nueva cuota de comisión",
    html: wrapHtml("Nueva cuota de comisión", `
      <p>Se generó la cuota <strong>${numeroCuota} de ${comisionMeses}</strong> de una de tus comisiones, por <strong>${fmtARS(monto)}</strong>.</p>
      <p>La vas a cobrar en la próxima liquidación mensual, junto con el resto de lo que acumules este mes.</p>
      ${ctaButton("Ver mis comisiones", "/panel/comisiones")}
    `),
  };
}

export function emailLiquidacionPagada(monto: number, periodoLabel: string) {
  return {
    subject: `Te transferimos tu liquidación de ${periodoLabel}`,
    html: wrapHtml("Recibiste tu liquidación mensual", `
      <p>Te transferimos <strong>${fmtARS(monto)}</strong> por tus comisiones de <strong>${periodoLabel}</strong>.</p>
      <p>Ahora necesitamos tu factura para poder pagarte lo que acumules el mes que viene. Subila desde tu panel, sección Facturas, <strong>cuanto antes</strong> — antes de que corramos la próxima liquidación (suele ser en los primeros días del mes). Datos para hacerla:</p>
      ${datosFacturaHtml(monto)}
      <p style="font-size:13px; color:#5B6577;">Si no está subida y aprobada para ese momento, no vas a entrar en ese pago hasta que la mandes — tus comisiones se siguen acumulando igual y las cobrás todas juntas apenas te pongas al día.</p>
      ${ctaButton("Subir mi factura", "/panel/facturas")}
    `),
  };
}

export function emailRecordatorioFacturaPendiente(monto: number, periodoLabel: string) {
  return {
    subject: `Nos falta tu factura de ${periodoLabel}`,
    html: wrapHtml("Todavía no recibimos tu factura", `
      <p>Te transferimos <strong>${fmtARS(monto)}</strong> por tus comisiones de <strong>${periodoLabel}</strong> y todavía no nos llegó tu factura.</p>
      <p>Subila cuanto antes desde tu panel, sección Facturas — si no está subida y aprobada para la próxima liquidación, no vas a entrar en ese pago hasta enviarla.</p>
      ${datosFacturaHtml(monto)}
      ${ctaButton("Subir mi factura", "/panel/facturas")}
    `),
  };
}

export function emailFacturaVencidaBloqueo(monto: number, periodoLabel: string) {
  return {
    subject: `Falta tu factura de ${periodoLabel} — te frena el próximo pago`,
    html: wrapHtml("Factura pendiente: liquidación en pausa", `
      <p>Seguimos sin recibir tu factura por la liquidación de <strong>${periodoLabel}</strong> (<strong>${fmtARS(monto)}</strong> que te transferimos).</p>
      <p>Hasta que la subas y la aprobemos, <strong>no vas a entrar en la liquidación mensual</strong> — tus comisiones se acumulan igual y las cobrás todas juntas apenas te pongas al día.</p>
      <p>Subí la factura que falta desde tu panel, sección Facturas, para destrabar el cobro.</p>
      ${ctaButton("Subir mi factura", "/panel/facturas")}
    `),
  };
}

export function emailAdminResellersBloqueados(items: { nombre: string; codigo: string; periodoLabel: string; monto: number }[]) {
  const filas = items
    .map((i) => `<li><strong>${i.nombre}</strong> (${i.codigo}) — ${i.periodoLabel}, ${fmtARS(i.monto)}</li>`)
    .join("");
  return {
    subject: `${items.length} revendedor${items.length !== 1 ? "es" : ""} en bloqueo por factura vencida`,
    html: wrapHtml("Revendedores bloqueados por factura vencida", `
      <p>Estos revendedores no enviaron la factura dentro del plazo y quedan excluidos de la próxima liquidación hasta que la suban:</p>
      <ul>${filas}</ul>
      ${ctaButton("Ver Liquidaciones", "/admin/liquidaciones")}
    `),
  };
}

export function emailFacturaLiquidacionSubida(revendedorNombre: string, codigoVentas: string, monto: number) {
  return {
    subject: "Un revendedor subió una factura para revisar",
    html: wrapHtml("Factura de liquidación para revisar", `
      <p><strong>${revendedorNombre}</strong> (${codigoVentas}) subió la factura de su liquidación por <strong>${fmtARS(monto)}</strong>.</p>
      <p>Revisala y aprobala (o rechazala) en el panel de superadmin, sección Liquidaciones. Hasta que la apruebes, el revendedor sigue contando como deuda de factura.</p>
      ${ctaButton("Revisar en Liquidaciones", "/admin/liquidaciones")}
    `),
  };
}

export function emailFacturaLiquidacionAprobada(periodoLabel: string, monto: number) {
  return {
    subject: `Aprobamos tu factura de ${periodoLabel}`,
    html: wrapHtml("Factura aprobada", `
      <p>Revisamos y <strong>aprobamos</strong> tu factura de <strong>${periodoLabel}</strong> por <strong>${fmtARS(monto)}</strong>. No tenés que hacer nada más.</p>
      ${ctaButton("Ver mis facturas", "/panel/facturas")}
    `),
  };
}

export function emailFacturaLiquidacionRechazada(periodoLabel: string, monto: number, motivo: string) {
  return {
    subject: `Necesitamos que corrijas tu factura de ${periodoLabel}`,
    html: wrapHtml("Factura rechazada", `
      <p>Revisamos tu factura de <strong>${periodoLabel}</strong> por <strong>${fmtARS(monto)}</strong> y no la pudimos aceptar.</p>
      <p><strong>Motivo:</strong> ${motivo}</p>
      <p>Subí una factura corregida desde tu panel, sección Facturas. El plazo de vencimiento sigue corriendo, así que no la dejes pasar. Datos para la factura:</p>
      ${datosFacturaHtml(monto)}
      ${ctaButton("Subir factura corregida", "/panel/facturas")}
    `),
  };
}

/** Bloque con los links de referido del revendedor, listos para copiar y compartir. */
function linksHtml(links: LinksRevendedor): string {
  const fila = (titulo: string, sub: string, url: string) => `
    <div style="background:#F7F8FA; border:1px solid #E9ECEF; border-radius:12px; padding:12px 14px; margin-bottom:10px;">
      <div style="font-weight:700; color:#0C2A45;">${titulo}</div>
      <div style="font-size:12.5px; color:#5B6577; margin-bottom:4px;">${sub}</div>
      <a href="${url}" style="font-size:13.5px; color:#0E6BA8; word-break:break-all;">${url}</a>
    </div>`;
  return `
    <div style="margin:14px 0;">
      ${links.productos.map((p) => fila(p.nombre, p.dominio, p.url)).join("")}
      ${fila("Link general", "Todos tus productos en una sola página — el cliente elige", links.general)}
    </div>`;
}

/** Links del revendedor + comisión vigente, lo que necesitan los mails con links para compartir. */
export async function datosParaCompartir(codigoVentas: string) {
  const [links, config] = await Promise.all([getLinksRevendedor(codigoVentas), getConfiguracion()]);
  return { links, comision: { monto: Number(config.comisionMonto), meses: config.comisionMeses } };
}

function comisionTexto(monto: number, meses: number): string {
  return `<strong>${fmtARS(monto)} por mes durante ${meses} meses</strong> (${fmtARS(monto * meses)} en total por cada cliente)`;
}

export function emailBienvenida(nombre: string | undefined, links: LinksRevendedor, comision: { monto: number; meses: number }) {
  const saludo = nombre ? `¡Hola ${nombre}!` : "¡Bienvenido/a a glob.ar!";
  return {
    subject: "Tu cuenta de revendedor está lista — ya podés empezar a vender",
    html: wrapHtml("¡Tu cuenta ya está creada!", `
      <p>${saludo} Ya sos revendedor de glob.ar y <strong>podés empezar a vender hoy mismo</strong>. Estos son tus links personales — compartilos por WhatsApp, redes o donde quieras:</p>
      ${linksHtml(links)}
      <p>Cuando alguien se registra con tu link y se suscribe a un plan pago, ganás ${comisionTexto(comision.monto, comision.meses)}.</p>
      <p style="margin-top:16px;"><strong>Para cobrar</strong>, completá tus datos personales y de cobro (DNI, provincia, localidad, teléfono, CBU o alias, titular de la cuenta y CUIT/CUIL) en <strong>Perfil → Datos de cobro</strong>. No hacen falta para arrancar, pero sí para entrar en la liquidación mensual.</p>
      <p>La primera vez que entres a tu panel vas a ver un <strong>video corto sobre cómo funciona glob.ar</strong> con unas preguntas — podés verlo en ese momento o entrar directo al panel. Las capacitaciones de cada producto (en la sección <strong>Capacitación</strong>) son opcionales, pero te ayudan a vender más.</p>
      ${ctaButton("Ir a mi panel", "/panel/productos")}
      <p style="font-size:13px; color:#5B6577;">Cualquier duda, escribinos a <strong>hola@glob.ar</strong>.</p>
    `),
  };
}

export function emailAumentoComision(nombre: string | undefined, links: LinksRevendedor, comision: { monto: number; meses: number }) {
  const saludo = nombre ? `¡Hola ${nombre}!` : "¡Hola!";
  return {
    subject: `Aumentamos tu comisión: ahora ${fmtARS(comision.monto)} por mes`,
    html: wrapHtml("¡Aumentamos tu comisión!", `
      <p>${saludo} Tenemos una buena noticia: desde hoy, por cada cliente que se suscribe a un plan pago con tu link ganás ${comisionTexto(comision.monto, comision.meses)}.</p>
      <p>Además, ya no hace falta aprobar ninguna capacitación para vender: <strong>todos los productos están habilitados</strong> en tu cuenta. Estos son tus links personales para compartir:</p>
      ${linksHtml(links)}
      ${ctaButton("Ir a mis productos", "/panel/productos")}
      <p style="font-size:13px; color:#5B6577;">Cualquier duda, escribinos a <strong>hola@glob.ar</strong>.</p>
    `),
  };
}

/** A quién ofrecerle cada producto en el mail de links de reventa; un producto sin entrada usa el texto genérico. */
const OFERTA_POR_PRODUCTO: Record<string, { pregunta: string; oferta: string; imagen: string; alt: string }> = {
  agendaonline: {
    pregunta: "¿Conocés alguna peluquería, estética o barbería?",
    oferta: "Ofrecele <strong>agendaonline</strong> con tu link de vendedor",
    imagen: "https://agendaonline.com.ar/og-image.png",
    alt: "Agenda online — Reservá tu turno",
  },
  nume: {
    pregunta: "¿Conocés algún local de comida?",
    oferta: "Ofrecele <strong>nume.com.ar</strong> con tu link de vendedor",
    imagen: "https://nume.com.ar/og-image.png",
    alt: "NuMe — Menú QR, pedidos y reservas",
  },
};

/**
 * Mail masivo con los links de reventa, con la estética del modal de bienvenida
 * de /panel/onboarding. Maquetado con tablas y estilos inline (sin wrapHtml)
 * porque los clientes de mail no soportan el CSS del modal.
 */
export function emailLinksReventa(nombre: string | undefined, links: LinksRevendedor, comision: { monto: number; meses: number }) {
  const total = fmtARS(comision.monto * comision.meses);
  const fuente = "font-family:'Figtree','Open Sans',system-ui,-apple-system,'Segoe UI',sans-serif;";

  const tarjetas = links.productos.map((p) => {
    const o = OFERTA_POR_PRODUCTO[p.nombre.toLowerCase()];
    const pregunta = o?.pregunta ?? `¿Conocés a alguien que necesite ${p.nombre}?`;
    const oferta = o?.oferta ?? `Ofrecele <strong>${p.nombre}</strong> con tu link de vendedor`;
    const imagen = o
      ? `<a href="${p.url}"><img src="${o.imagen}" alt="${o.alt}" width="496" style="display:block; width:100%; max-width:496px; height:auto; border:0; border-radius:14px;"></a>`
      : "";
    return `
      <tr><td style="padding:0 20px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F6FA; border:1px solid #E4E6F2; border-radius:18px;">
          <tr><td style="padding:22px 20px 20px; ${fuente}">
            <div style="font-size:21px; line-height:1.25; font-weight:800; color:#132A6E;">${pregunta}</div>
            <div style="font-size:15px; line-height:1.5; color:#5B6577; margin:6px 0 14px;">${oferta}</div>
            ${imagen}
            <div style="margin-top:14px; background:#ffffff; border:1px dashed #B3A6E2; border-radius:12px; padding:12px 14px; text-align:center;">
              <a href="${p.url}" style="font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace; font-size:13px; color:#1E3AA8; text-decoration:none; word-break:break-all;">${p.url}</a>
            </div>
          </td></tr>
        </table>
      </td></tr>`;
  }).join("");

  return {
    subject: `¿Conocés una peluquería o un local de comida? Ganá ${total}`,
    html: `
    <div style="background:#EEF0F8; padding:24px 12px;">
      <table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px; margin:0 auto; background:#ffffff; border-radius:28px; overflow:hidden;">
        <tr><td style="background:#1E3AA8; padding:30px 28px 30px; ${fuente}">
          <div style="font-weight:800; font-size:20px; color:#ffffff;">glob<span style="color:#B3A6E2;">.ar</span></div>
          <div style="margin-top:20px;"><span style="display:inline-block; border:1px solid #8E86C9; border-radius:999px; padding:5px 12px; font-family:'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace; font-size:11px; letter-spacing:1.5px; color:#E7CFE0;">TUS LINKS DE REVENTA</span></div>
          <div style="margin-top:14px; font-size:28px; line-height:1.15; font-weight:800; color:#ffffff;">${nombre ? `¡Hola ${nombre}!` : "¡Hola!"} Seguro conocés a alguien que los necesita</div>
        </td></tr>
        <tr><td style="height:20px; line-height:20px; font-size:0;">&nbsp;</td></tr>
        ${tarjetas}
        <tr><td style="padding:0 20px 20px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1E3AA8; border-radius:18px;">
            <tr><td align="center" style="padding:24px 20px 26px; ${fuente}">
              <div style="font-size:16px; font-weight:600; color:#ffffff;">y ganá una comisión de</div>
              <div style="font-size:52px; line-height:1.1; font-weight:900; color:#E7CFE0; margin:4px 0;">${total}</div>
              <div style="font-size:14px; color:#D5D9F2;">por cada negocio que se suscribe con tu link</div>
              <div style="margin-top:18px;"><a href="${PANEL_URL}/panel/productos" style="display:inline-block; background:#ffffff; color:#1E3AA8; text-decoration:none; font-weight:700; font-size:14.5px; padding:13px 28px; border-radius:999px;">Ir al panel de control</a></div>
            </td></tr>
          </table>
        </td></tr>
        <tr><td align="center" style="padding:0 20px 26px; ${fuente} font-size:12.5px; color:#9AA3B2;">
          Cualquier duda, escribinos a <strong>hola@glob.ar</strong><br>glob.ar — programa de revendedores
        </td></tr>
      </table>
    </div>`,
  };
}

export function emailRevendedorNuevo(nombre: string, email: string) {
  return {
    subject: "Se registró un nuevo revendedor",
    html: wrapHtml("Nuevo revendedor en glob.ar", `
      <p><strong>${nombre}</strong> (${email}) confirmó su email y se registró como revendedor.</p>
      ${ctaButton("Ver revendedores", "/admin/revendedores")}
    `),
  };
}

export function emailVerificarCuenta(codigo: string, verifyUrl: string) {
  return {
    subject: "Confirmá tu cuenta — glob.ar",
    html: wrapHtml("Confirmá tu cuenta", `
      <p>Para activar tu cuenta de revendedor, confirmá tu email:</p>
      <p style="text-align:center; margin: 24px 0;">
        <a href="${verifyUrl}" style="display:inline-block; background:#0E6BA8; color:#fff; text-decoration:none; font-weight:700; font-size:14.5px; padding:12px 28px; border-radius:10px;">Confirmar mi cuenta</a>
      </p>
      <p style="font-size:13px; color:#5B6577;">Si el botón no funciona, entrá a <a href="${verifyUrl}" style="color:#0E6BA8;">este enlace</a>.</p>
      <p style="margin-top:20px;">También podés ingresar este código en la página de verificación:</p>
      <p style="text-align:center; font-family: ui-monospace, monospace; font-size:26px; font-weight:800; letter-spacing:0.2em; color:#0C2A45;">${codigo}</p>
      <p style="font-size:12px; color:#9AA3B2; margin-top:20px;">El código vence en 15 minutos, el enlace en 24 horas. Si no creaste esta cuenta, ignorá este mensaje.</p>
    `),
  };
}

export function emailRecuperarPassword(resetUrl: string) {
  return {
    subject: "Recuperá tu contraseña — glob.ar",
    html: wrapHtml("Recuperá tu contraseña", `
      <p>Pediste restablecer la contraseña de tu cuenta de revendedor. Entrá al siguiente enlace para elegir una nueva:</p>
      <p style="text-align:center; margin: 24px 0;">
        <a href="${resetUrl}" style="display:inline-block; background:#0E6BA8; color:#fff; text-decoration:none; font-weight:700; font-size:14.5px; padding:12px 28px; border-radius:10px;">Elegir nueva contraseña</a>
      </p>
      <p style="font-size:13px; color:#5B6577;">Si el botón no funciona, entrá a <a href="${resetUrl}" style="color:#0E6BA8;">este enlace</a>.</p>
      <p style="font-size:12px; color:#9AA3B2; margin-top:20px;">El enlace vence en 1 hora. Si no pediste esto, ignorá este mensaje: tu contraseña no cambia hasta que uses el enlace.</p>
    `),
  };
}

export function emailFacturaSubida(revendedorNombre: string, codigoVentas: string, monto: number) {
  return {
    subject: "Nueva factura subida por un revendedor",
    html: wrapHtml("Nueva factura para revisar", `
      <p><strong>${revendedorNombre}</strong> (${codigoVentas}) subió una factura por <strong>${fmtARS(monto)}</strong>.</p>
      <p>Podés revisarla desde el panel de superadmin, sección Liquidaciones.</p>
      ${ctaButton("Ver Liquidaciones", "/admin/liquidaciones")}
    `),
  };
}

export function emailCuentaActivada() {
  return {
    subject: "Tu cuenta de revendedor está activa",
    html: wrapHtml("¡Tu cuenta está activa!", `
      <p>Tu cuenta de revendedor en glob.ar fue activada — ya podés generar ventas y cobrar comisiones con normalidad.</p>
      ${ctaButton("Ir a mi panel", "/panel")}
      <p style="font-size:13px; color:#5B6577;">Cualquier duda, escribinos a <strong>hola@glob.ar</strong>.</p>
    `),
  };
}

export function emailCuentaDesactivada() {
  return {
    subject: "Tu cuenta de revendedor fue desactivada",
    html: wrapHtml("Tu cuenta fue desactivada", `
      <p>Tu cuenta de revendedor en glob.ar fue desactivada por el equipo de glob.ar. Mientras esté así, no vas a poder generar nuevas ventas ni comisiones.</p>
      <p>Si tenés dudas o creés que es un error, escribinos a <strong>hola@glob.ar</strong>.</p>
    `),
  };
}

export function emailRespuestaContacto(mensaje: string) {
  return {
    subject: "Re: tu consulta a glob.ar",
    html: wrapHtml("Respuesta a tu consulta", `
      <p style="white-space:pre-wrap;">${mensaje}</p>
      <p style="margin-top:20px;">— Equipo glob.ar</p>
    `),
  };
}

export function emailMensajeRevendedor(asunto: string, mensaje: string) {
  return {
    subject: asunto,
    html: wrapHtml(asunto, `
      <p style="white-space:pre-wrap;">${mensaje}</p>
      ${ctaButton("Ir a mi panel", "/panel")}
      <p style="margin-top:20px;">— Equipo glob.ar</p>
    `),
  };
}

export function emailContacto(nombre: string, email: string, mensaje: string) {
  return {
    subject: `Nuevo mensaje de contacto de ${nombre}`,
    html: wrapHtml("Nuevo mensaje desde la landing", `
      <p><strong>${nombre}</strong> (${email}) escribió desde el formulario de contacto:</p>
      <p style="background:#F7F8FA; border-radius:10px; padding:14px 16px; white-space:pre-wrap;">${mensaje}</p>
      ${ctaButton("Ver consultas", "/admin/contacto")}
    `),
  };
}
