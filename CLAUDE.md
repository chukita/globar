@AGENTS.md

# globar

Panel de gestión de revendedores (superadmin, login, panel, revendedores) sobre Next.js.

## Modelo de negocio

glob.ar es la plataforma de reventa de dos productos SaaS propios: **agendaonline** (agendaonline.com.ar) y **nume** (nume.com.ar).

1. Alguien se registra en glob.ar (Google o email+password) → automáticamente se crea su fila en `revendedores` con un **código de ventas único**: 3 primeras letras del nombre + número random de 3 cifras (ej. `CAR526` para Carlos Costantino), generado por `generarCodigoVendedor()` en `lib/codigoVendedor.ts` — comprueba contra la DB que el código no exista y reintenta con otro número si colisiona. Se usa tanto en `lib/revendedor.ts` (alta por Google) como en `app/api/registro/route.ts` (alta por email+password). Los vendedores dados de alta antes de este cambio conservan su código viejo (formatos previos: puramente numérico, `GLOBMQ-7K2`, o iniciales+secuencia) — no se migran retroactivamente. Ver "Registro en 2 pasos y verificación de email" más abajo para el detalle del alta por email+password.
2. El revendedor comparte su link por producto: `https://{dominio-del-producto}/?vendedor={codigoVentas}` (armado en `/panel/perfil` y `/panel/productos`).
3. Cuando el cliente se registra con ese link (todavía sin pagar), el producto le pega a `POST /api/webhooks/registro` (JSDoc del payload en `src/app/api/webhooks/registro/route.ts`, campo `codigoRevendedor` opcional) con el mismo header `x-webhook-secret: $WEBHOOK_SECRET`. Eso crea una fila en `registros` (idempotente por `productoId`+`externoId`) — es la señal de "lead", separada de `ventas`. El revendedor ve estos registros en `/panel/clientes`, tab "Registrados", junto a los "Suscriptos" (los que además pagaron). **Implementado y en producción del lado de agendaonline** desde el 15/08/2026 (repo `barber-turnos`, ver `server/src/globarReferral.ts` → `notifyGlobarRegistroSafe` y la sección "Programa de revendedores" de su CLAUDE.md), env var `GLOBAR_REGISTRO_WEBHOOK_URL` del lado de `barber-turnos`. **nume todavía no lo tiene**.
4. Cuando el cliente se registra con ese link y paga, el producto le pega a `POST /api/webhooks/pago` (JSDoc del payload en `src/app/api/webhooks/pago/route.ts`, campo `codigoRevendedor`) con header `x-webhook-secret: $WEBHOOK_SECRET`. **Implementado y en producción del lado de agendaonline** (repo `barber-turnos`, ver `server/src/globarReferral.ts` y la sección "Programa de revendedores" de su CLAUDE.md) desde el 12/08/2026. **nume todavía no lo tiene** — Cynthia está trabajando en ese repo, coordinar antes de tocarlo.
5. Cuando ese webhook de pago llega con un `codigoRevendedor` válido, glob.ar genera una cuota de comisión (monto y cantidad de meses configurables, ver abajo).
6. **Se cobra primero y se factura después** (rediseño de sept. 2026, commit `d6971c2`). Flujo mensual, todo desde `/admin/liquidaciones` (server actions en `src/lib/liquidaciones-actions.ts`):
   1. A principio de mes el superadmin **liquida**: `confirmarLiquidacionAction` agrupa todas las cuotas `generada` del revendedor acumuladas hasta fin del mes anterior en una fila de `liquidaciones`, transfiere la plata a mano por Mercado Pago y sube el comprobante. Las cuotas pasan a `liquidada`.
   2. El revendedor tiene que subir su factura en PDF desde `/panel/facturas` (por el monto exacto de la liquidación) **antes de la liquidación del mes siguiente** — si queda pendiente, no entra en ese pago (punto 4). `configuracion.mesesGraciaFactura` (default 1) solo se snapshotea en `liquidaciones.facturaVenceEn` para el ritmo de los recordatorios (punto 5), ya no es un plazo duro. `/panel/facturas` incluye una **guía paso a paso** para emitirla en AFIP Comprobantes en Línea, precalculada para ese pago (`FacturaGuia`, `src/components/FacturaGuia.tsx`). Los datos del receptor viven en **`DATOS_FISCALES` (`src/lib/constants.ts`)** — nombre legal (`Carlos Hugo Costantino`), nombre comercial (`Grupo Globaliza`), CUIT `20-29739072-5`, condición IVA `Responsable Monotributo`, tipo `Factura C`; se muestran en el panel de facturas y en los mails `emailLiquidacionPagada` / `emailRecordatorioFacturaPendiente` / `emailFacturaLiquidacionRechazada` (`src/lib/email.ts` → `datosFacturaHtml`). No se incluye el domicilio a propósito: ARCA lo completa del padrón al cargar el CUIT.
   3. Al subir el PDF la liquidación queda **`en_revision`** — NO se cierra nada, las cuotas siguen en `liquidada`. El superadmin la revisa en `/admin/liquidaciones`:
      - **`aprobarFacturaLiquidacionAction`** → liquidación `facturada` (terminal) y recién ahí las cuotas pasan a `pagada`.
      - **`rechazarFacturaLiquidacionAction`** (motivo obligatorio) → vuelve a `pagada`, se limpia el `facturaUrl`, se guarda `facturaRechazoMotivo` y se le avisa al revendedor. Tiene que subir una nueva; el `facturaVenceEn` no se reinicia.
   4. **Bloqueo**: si un revendedor tiene **cualquier** liquidación anterior cuya factura no está **aprobada** — sea `pagada` (no subió nada) o `en_revision` (subió, falta aprobarla) — queda excluido de la liquidación siguiente hasta ponerse al día. **No importa `facturaVenceEn`**: el pago es mensual (cae cualquier día del 1 al 10) y no debe quedar ninguna factura pendiente para habilitar el siguiente. Las comisiones se le siguen acumulando y se pagan **todas juntas** en la primera liquidación después de regularizar. El preview del admin distingue el motivo ("factura pendiente sin enviar" vs "factura en revisión sin aprobar"). Chequeado tanto en el preview (`getPreviewLiquidacionMesAnterior`) como en `confirmarLiquidacionAction`.
   5. **Recordatorios automáticos** (`src/lib/recordatorios-liquidacion.ts` + cron diario, ver más abajo): sobre las liquidaciones en `pagada`, aviso suave `RECORDATORIO_SUAVE_DIAS_ANTES` (10) días antes de `facturaVenceEn` y aviso de bloqueo al pasar esa fecha. `facturaVenceEn` ya **no gatea el bloqueo** (punto 4), solo marca el ritmo de estos recordatorios. Una `en_revision` es problema del admin, la ve marcada en su panel.

   (El `facturas`/`cuotas_facturas` legacy y `/admin/facturas` son del flujo viejo — factura antes de cobrar —; no se escriben más, se conservan para histórico.)
7. `POST /api/webhooks/pago/anular` sigue existiendo (recibe `{pagoId}`, anula la cuota solo si sigue en `generada`, no toca nada si ya está `facturada`/`pagada`), pero **hoy nadie lo llama automáticamente** — del lado de agendaonline el reembolso por derecho de arrepentimiento (baja + reembolso dentro de los 10 días de Ley 24.240) pasó a ser 100% manual (el cliente pide la devolución por mail y el superadmin la procesa a mano en Mercado Pago, ver la sección "Derecho de arrepentimiento" del `CLAUDE.md` de `barber-turnos`). Si eso pasa y la cuota de comisión de esa venta todavía no fue facturada ni pagada, hay que anularla a mano acá (tabla `cuotas`, `status='anulada'`) — no hay tooling para esto todavía, se hace por SQL directo.

### Registro en 2 pasos y verificación de email

El alta por email+contraseña (`/registro`) es solo el **paso 1**: nombre, email, contraseña. Los datos propios del vendedor (DNI, fecha de nacimiento, provincia/localidad, teléfono, "puede facturar") se piden en un **paso 2** separado, `/panel/completar-perfil` — que ya existía de antes para las altas por Google (que no traen esos datos) y ahora también cubre el alta por email. El layout del panel (`src/app/panel/(app)/layout.tsx`) redirige ahí automáticamente a cualquier revendedor con esos campos incompletos, en cada request — no hace falta "recordar" si alguien lo completó o no.

Después de completar el perfil hay un **paso 3**: onboarding general obligatorio en `/panel/onboarding` (video `public/capacitacion/onboarding.mp4` + quiz de múltiple choice, `src/lib/onboardingQuiz.ts`). El mismo layout redirige ahí mientras `revendedores.onboardingCompletedAt` sea `NULL`; se completa con la server action `completarOnboardingGlobalAction` (`src/lib/actions.ts`). Cadena completa: `completar-perfil` → `onboarding` → panel. Los revendedores que ya existían cuando se agregó este paso quedaron con `onboardingCompletedAt` backfilleado (no se los bloquea retroactivamente) — solo aplica a altas nuevas. El video y una guía de ventas quedan además visibles después en `/panel/capacitacion` (card "Onboarding glob.ar", sin gate de quiz ahí). **Desde 2026-11-29 el video + quiz se puede saltear:** al entrar a `/panel/onboarding` aparece un modal de bienvenida con los links de reventa (`WelcomeModal` en `OnboardingClient.tsx`); "Ver el video de bienvenida" lo cierra y deja el video + quiz, e "Ir al panel de control" llama a `omitirOnboardingGlobalAction`, que marca `onboardingCompletedAt` sin evaluación (decisión de Cynthia).

El alta por email+contraseña además requiere **verificar el email** antes de poder loguearse (Google no lo necesita — Google ya lo confirma):

1. `POST /api/registro` crea `users`+`revendedores` igual que antes, pero con `emailVerified: null`, y manda un mail (`emailVerificarCuenta` en `lib/email.ts`) con un código de 6 dígitos (vence en 15 min) y un link mágico (vence en 24 h) — ambos guardados hasheados en la tabla `verificaciones_email` (una fila por usuario; "reenviar" reemplaza los dos juntos).
2. El usuario confirma en `/registro/verificar` (tipeando el código) o abriendo el link (`/registro/confirmar`) — ambos caminos pegan a `POST /api/registro/verificar`, que valida, marca `users.emailVerified`, borra la fila de verificación, y devuelve un token de un solo uso para loguear automáticamente sin re-pedir la contraseña (`signIn("email-verificado", {token})` — mismo mecanismo HMAC que la impersonación de superadmin, ver `lib/impersonar.ts`, con un `purpose` distinto para que un token no sirva para el otro caso).
3. El Credentials provider por defecto (`lib/auth.ts`) rechaza el login si `!user.emailVerified` — mismo error genérico que contraseña incorrecta, para no revelar el estado de verificación por email (anti-enumeración). `/login` tiene un link "Reenviar código" hacia `/registro/verificar` para quien se registró y no llegó a confirmar.
4. Lockout: 6 códigos incorrectos seguidos borran la verificación pendiente (hay que pedir un reenvío). Rate limiting liviano en memoria en los 3 endpoints de registro (`lib/rateLimit.ts`) — no hay Turnstile/captcha en este flujo.
5. **Cuentas creadas antes de este cambio no quedan bloqueadas**: la migración que agregó `verificaciones_email` incluyó un backfill (`UPDATE users SET email_verified = created_at WHERE email_verified IS NULL`).

### Recuperación de contraseña

`/login` → "¿Olvidaste tu contraseña?" lleva a `/recuperar`. El usuario escribe su email; `POST /api/recuperar` responde siempre `{ ok: true }` (anti-enumeración) y, **solo si existe un `users` con `password` no nulo** (las cuentas de solo-Google no tienen), crea una fila en `resets_password` (una por usuario, `onConflictDoUpdate`) con un token de link hasheado que vence en **1 h**, y manda `emailRecuperarPassword` (`lib/email.ts`) con el link `/recuperar/nueva?token=…`. Esa página postea `{ token, password }` al mismo endpoint; `resetearPasswordConToken` (`lib/passwordReset.ts`) escanea las filas vigentes, matchea el token con bcrypt, setea `users.password` y además `users.emailVerified` (el usuario probó que controla la casilla), y borra la fila — un solo uso. Mínimo 8 caracteres. Rate limiting en memoria (`lib/rateLimit.ts`): 5 pedidos y 20 intentos de seteo por IP cada 15 min.

### Reglas de negocio configurables

Monto por cuota y cantidad de cuotas **no están hardcodeados** — viven en la tabla singleton `configuracion` (`id` fijo = 1, con `CHECK` constraint), editable desde `/admin/configuracion` (solo superadmin). Default: $6.000 × 4 meses ($24.000 por cliente; subió de $5.000 en oct. 2026, migración `0024_comision_6000` actualiza la fila si seguía en 5000). El webhook de pagos (`src/app/api/webhooks/pago/route.ts`) lee esto en cada request, no cachea.

(Hasta agosto de 2026 existió también `diasLiquidacionMp`, una ventana de espera antes de que una cuota fuera facturable — se sacó porque dejó de tener sentido una vez que el reembolso por derecho de arrepentimiento pasó a ser manual del lado de agendaonline: ya no hay riesgo de pagarle comisión al revendedor por una venta que se cae, así que una cuota "generada" es facturable de inmediato.)

Un superadmin puede habilitar/deshabilitar productos por revendedor desde `/admin/revendedores` (tabla `habilitaciones`, constraint único `revendedor_id + producto_id`).

## Stack

- **Frontend/Backend**: Next.js 16 (App Router) + React 19 + Tailwind 4.
- **DB**: PostgreSQL vía Drizzle ORM (`src/db/schema.ts`), Postgres local con Docker Compose.
- **Auth**: NextAuth v5 (`@auth/drizzle-adapter`), passwords con bcryptjs. Dos flujos separados:
  - **Revendedores** (`/login`): Google OAuth o email+password, rol `revendedor` por default.
  - **Superadmin** (`/admin/login`): **solo contraseña, sin usuario** (provider `Credentials` con `id: "superadmin"` en `auth.ts`), comparada con bcrypt contra `SUPERADMIN_PASSWORD_HASH`. No está ligado a ninguna fila de `users` — mismo espíritu que el login de sistema de Agenda Online (clave única compartida), pero integrado a NextAuth (no un sistema paralelo) para reusar middleware/sesión/logout.
- Logout real en ambos paneles vía server action (`lib/actions.ts` → `logoutAction`, usa el `signOut` que exporta `auth.ts`).

## Comandos frecuentes

> Docker Desktop en la máquina de Carlos no queda corriendo por default. Si necesitás la DB local (para levantar `npm run dev`, correr migraciones, verificar un cambio en el navegador, etc.) y `docker compose`/`docker info` falla, arrancar Docker Desktop primero (`Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'` y esperar a que `docker info` responda, ~30-60s) en vez de asumir que no se puede verificar.

```bash
docker compose up -d      # levanta postgres local
npm run dev                # next dev

npm run db:generate        # genera migración desde el schema
npm run db:migrate         # aplica migraciones
npm run db:push            # push directo del schema (sin migración)
npm run db:studio          # UI de Drizzle Studio
npm run seed:admin         # crea usuario admin inicial (rol superadmin ligado a un user — legacy, ver nota abajo)
npm run seed:productos      # siembra agendaonline/nume en la tabla productos (idempotente)
```

### Tests E2E (Playwright)

`npm run test:e2e` (con el Postgres de `docker compose` levantado). Corren en CI (job `e2e`) y **la imagen y el deploy a producción dependen de que pasen**.

- Playwright levanta su propio Next en `:3100` contra una base aparte, `globar_e2e` (`e2e/prepare-db.mjs` la crea, migra y siembra los productos). En CI usa `next build` + `next start`; en local, `next dev` con `distDir` `.next-e2e` para no chocar con el `npm run dev` normal.
- En local corre con `NODE_ENV=test` para que Next **no cargue `.env.local`**: si lo carga, además de mezclar credenciales reales, expande los `$` de las variables ya definidas y el hash bcrypt de `SUPERADMIN_PASSWORD_HASH` llega vacío. Consecuencia: `CI=1 npx playwright test` en local falla en los tests del superadmin (en el CI de verdad no hay `.env.local`).
- Specs: `publico` (home, landing `/r/`, SEO), `alta` (registro → verificación → onboarding con quiz), `ventas` (webhooks de registro y pago, cuotas, idempotencia, tope de meses), `liquidacion` (pago, factura, aprobación/rechazo, bloqueo), `acceso` (logins y permisos). Los revendedores de prueba se crean directo en la base (`e2e/helpers.ts` → `crearRevendedor`); el alta por la UI se prueba una sola vez (el registro tiene rate limit de 5/hora por IP).
- Si cambiás textos o flujos de esas pantallas, actualizá los specs en el mismo commit: si no, el CI frena el deploy.

> Nota: `seed:admin` crea un usuario con rol `superadmin` en la tabla `users` (login por email+password), pero **ya no es necesario para entrar al panel de superadmin** — ahora se entra por `/admin/login` con `SUPERADMIN_PASSWORD_HASH` únicamente. Se mantiene el script por compatibilidad.

## Variables de entorno

No hay `.env.example` en el repo todavía para desarrollo local — pedirle a Cynthia el `.env.local`. Para producción, la referencia real y actualizada es **`deploy/env.production.example`**. Resumen de lo que hace falta:

- `DATABASE_URL` (postgres, ver `docker-compose.yml` para user/pass/db locales: `globar`/`globar`/`globar`)
- `AUTH_SECRET` — secreto de NextAuth (`npx auth secret`).
- `AUTH_URL` — **imprescindible en producción/self-hosted**. Next.js self-hosted arma el `redirect_uri` de OAuth y otras URLs internas desde su propia dirección interna (`http://localhost:3000`), no desde los headers `X-Forwarded-*` que manda el reverse proxy (Caddy), aunque `AUTH_TRUST_HOST=true` esté seteado. Sin `AUTH_URL=https://glob.ar`, el login con Google falla con `redirect_uri_mismatch`. Ver `docker-compose.prod.yml` (usa `https://${PUBLIC_HOST}`).
- `AUTH_TRUST_HOST=true`
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — Google Cloud Console → OAuth Client. Redirect URI a autorizar ahí: `https://glob.ar/api/auth/callback/google`.
- `SUPERADMIN_PASSWORD_HASH` — hash bcrypt para el login de `/admin/login`. Generar con:
  ```bash
  npx tsx -e "import bcrypt from 'bcryptjs'; bcrypt.hash(process.argv[1], 12).then(console.log)" -- 'la-clave-elegida'
  ```
  **Ojo al pegarlo en el `.env` de la VM**: los hashes bcrypt empiezan con `$2b$12$...` y `docker compose` interpreta `$` como referencia a variables al parsear `.env` (incluso si la variable no se usa en el compose file) — hay que escapar cada `$` como `$$`, si no el valor queda vacío/corrupto sin ningún error visible más que un warning de "variable not set".
- `WEBHOOK_SECRET` — el que deben mandar agendaonline/nume en el header `x-webhook-secret` al pegarle a `/api/webhooks/pago`.
- `CRON_SECRET` — Bearer token que valida `POST /api/cron/recordatorios-liquidacion`. Tiene que valer lo mismo en el `.env` de la VM y en el secret `CRON_SECRET` del repo de GitHub (lo usa `.github/workflows/recordatorios-liquidacion.yml`, cron diario 12:00 UTC). Sin cron propio en la VM: el disparo vive en GitHub Actions.
- `UPLOAD_DIR` (opcional) — dónde se guardan las facturas subidas, default `/app/uploads` en el contenedor.

## Estructura clave

```
src/app/
  admin/            # panel superadmin (dashboard, ventas, comisiones, facturas, revendedores, configuracion, login)
  api/
    admin/configuracion/   # GET/PUT reglas de negocio (solo superadmin)
    auth/[...nextauth]/
    cron/recordatorios-liquidacion/  # POST protegido por Bearer $CRON_SECRET — cron diario de
                                     # recordatorios de factura pendiente (workflow recordatorios-liquidacion.yml)
    panel/facturas/         # subida de factura + listado, real desde el día 1
    webhooks/pago/          # recibe pagos de agendaonline/nume, genera cuotas de comisión
    webhooks/registro/      # recibe registros (leads) de agendaonline/nume, antes del pago
  identidad/        # sistema de diseño interno — NO tiene lógica de negocio, es documentación visual
  impersonar/        # puente para "Entrar como" (ver Feature de impersonación abajo) — fuera de /panel y /admin a propósito
  login/             # login de revendedores
  panel/             # panel del revendedor (productos, clientes, comisiones, facturas, perfil, capacitación)
  revendedores/      # landing pública de requisitos para sumarse
src/db/              # schema Drizzle (incluye tabla singleton `configuracion`)
src/lib/
  auth.ts / auth.config.ts   # NextAuth — auth.config.ts es edge-safe (usado por middleware), auth.ts tiene la lógica real (bcrypt, DB)
  impersonar.ts                # token HMAC de un solo uso (impersonación y sign-in post-verificación)
  revendedor.ts                # ensureRevendedor() — alta automática al loguearse
  codigoVendedor.ts             # generarCodigoVendedor() — código "3 letras + random" (ej. CAR526), chequea colisión
  verificacionEmail.ts          # código + link de verificación de email (registro por email+password)
  rateLimit.ts                  # rate limiter mínimo en memoria (endpoints de registro)
  configuracion.ts             # getConfiguracion() / updateConfiguracion() — singleton
  panel-data.ts                # queries del panel del revendedor
  admin-data.ts                # queries del panel de superadmin
  actions.ts                   # server actions (logout, marcar factura pagada, toggles de admin, impersonarRevendedorAction, etc.)
  liquidaciones-actions.ts     # server actions de superadmin: confirmar liquidación mensual, forzar recordatorios,
                               #   aprobar/rechazar la factura que sube el revendedor (liquidacion: pagada → en_revision
                               #   → facturada; rechazo vuelve a "pagada" con motivo). Solo una factura APROBADA
                               #   destraba el bloqueo por factura vencida — "en_revision" vencida sigue bloqueando.
  recordatorios-liquidacion.ts # procesarRecordatoriosLiquidacion() — lógica compartida por la action y el cron
                               #   (suave = 30 días antes del vencimiento, bloqueo = al vencer; forzar = sin throttle)
src/components/
scripts/
  seed-admin.ts
  seed-productos.ts
```

### Impersonación ("Entrar como")

El superadmin puede entrar al panel de un revendedor puntual sin conocer su contraseña, desde `/admin/revendedores` (lista) o `/admin/revendedores/[id]` (detalle), botón "Entrar como" — mismo espíritu que la impersonación de `barber-turnos` (`/system` → `admin-token`), pero implementada reusando NextAuth en vez de un JWT paralelo: `impersonarRevendedorAction` (protegida con `requireSuperadmin`) emite un token HMAC de un solo uso (`src/lib/impersonar.ts`, 60s de vida, firmado con `AUTH_SECRET`), la UI abre `/impersonar?token=...` en una pestaña nueva, que llama `signIn("impersonate", {...})` — un tercer `Credentials` provider (`auth.config.ts` + `auth.ts`) que valida el token y arranca una sesión NextAuth normal para ese revendedor.

**Trade-off asumido a propósito**: la cookie de sesión de NextAuth es una sola por navegador, no por pestaña — así que "Entrar como" reemplaza la sesión del superadmin en *todas* las pestañas del navegador hasta que se cierra esa vista. Por eso `/panel` muestra un banner fijo (`ImpersonandoBanner`) cuando `session.user.impersonated` es `true`, con un botón que llama `salirDeImpersonacionAction` (`signOut` + redirect a `/admin/login`, sin mirar el rol de la sesión actual porque es `revendedor`). Evitar tener `/admin` abierto en otra pestaña mientras se usa esto.

## SEO, asistentes de IA y origen de las altas

Muchas altas (en agendaonline, y probablemente acá) llegan recomendadas por ChatGPT, así que el sitio se optimiza también para modelos:

- `src/app/robots.ts` habilita explícitamente a los bots de IA (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, etc.). Un bot con grupo propio ignora el de `*`: los `disallow` van en los dos grupos. Ojo con los prefijos: `/r` a secas bloquearía también `/revendedores` y `/registro`, por eso es `/r/`.
- `src/app/llms.txt/route.ts` ([llmstxt.org](https://llmstxt.org)): resumen del programa en Markdown, con comisión y productos leídos de la DB. Si cambian requisitos o el flujo de cobro, actualizarlo.
- `src/app/sitemap.ts`, metadata por página (`title.template` en el layout raíz, canonical en cada página; las client pages la toman de un `layout.tsx` propio) y JSON-LD en la home (`Organization` + `WebSite` + `FAQPage`). Las preguntas del `FAQPage` salen de `preguntasFrecuentes()` (`src/lib/contenidoPublico.ts`), igual que la sección visible `#preguntas`.
- **Páginas de contenido** (oct. 2026): `/preguntas`, `/revender/[producto]` (agendaonline, nume) y `/guias/[slug]`. Los textos viven en `src/lib/contenidoPublico.ts` (la comisión llega por parámetro desde `configuracion`; planes y funciones de cada producto copiados de su `/llms.txt`, actualizarlos si cambian allá). Las 6 primeras preguntas son las de la home. Imagen para compartir: `src/app/opengraph-image.png` (1200×630, tiene **$24.000 escrito**: regenerarla si cambia la comisión). Next mezcla `openGraph` de forma superficial, así que cada página pública arma el suyo con `ogPagina()`.
- **Origen de las altas** (dashboard de `/admin`): `components/FirstTouch.tsx` guarda en la cookie `globar_ft` la página de entrada, el host del referer y los UTM de la primera visita (30 días). El alta la lee del lado del servidor — `/api/registro` por email y `ensureRevendedor` (desde el callback `jwt` de Google) — y la guarda en `revendedores.signup_source`. Clasificación en `lib/signupSource.ts`, mismo criterio que agendaonline y nume. Los revendedores anteriores figuran como "Sin dato".

## Estado actual (2026-08-08)

Ya no queda contenido de ejemplo en el panel ni en el admin — todo consulta la base real. Lo que **sigue siendo estático a propósito** (marketing/onboarding, no toca plata, no se tocó todavía):
- La landing pública (`src/app/page.tsx`) y sus constantes en `src/lib/constants.ts` (`PRODUCTS`, `STEPS`, `REQUISITOS`, precios de ejemplo).
- `/panel/capacitacion` ya no es un placeholder: tiene un sistema real de video + quiz por producto (`src/lib/capacitacionQuiz.ts`, `src/lib/actions.ts` → `completarCapacitacionAction`) que marca `habilitaciones` al aprobar — desde oct. 2026 es **opcional** y no destraba nada: todos los productos activos se comparten desde el alta. Lo único obligatorio es el onboarding general para revendedores nuevos (`/panel/onboarding`, video + quiz en `src/lib/onboardingQuiz.ts` → `completarOnboardingGlobalAction`), gateado en `panel/(app)/layout.tsx` vía `revendedores.onboardingCompletedAt` — ver "Registro en 2 pasos y verificación de email" más abajo. **Desde 2026-11-29 el video + quiz se puede saltear:** al entrar a `/panel/onboarding` aparece un modal de bienvenida con los links de reventa (`WelcomeModal` en `OnboardingClient.tsx`); "Ver el video de bienvenida" lo cierra y deja el video + quiz, e "Ir al panel de control" llama a `omitirOnboardingGlobalAction`, que marca `onboardingCompletedAt` sin evaluación (decisión de Cynthia).
- `/identidad` — página de sistema de diseño, no debería estar indexada/linkeada en producción pero no es prioritario sacarla.

Pendiente: **integrar nume** para que capture `?vendedor=` y llame al webhook de pagos, igual que ya hace agendaonline (ver "Modelo de negocio" arriba). Coordinar con Cynthia, que está trabajando en ese repo.

## Flujo de trabajo en equipo

> **Temporal (desde 2026-08-07, hasta que Carlos diga lo contrario):** el sitio está en producción pero todavía sin clientes reales, así que los cambios se pushean directo (sin PR). **Desde 2026-10-26 existe el ambiente de test** (ver "Ambiente de test" abajo): los cambios van primero a la rama `test` (deploy a test.glob.ar) y, una vez probados, se mergean a `main` (deploy a producción).
>
> **Desde 2026-08-09**: después de pushear a `main`, Carlos prueba él mismo que el deploy haya salido bien (entra al sitio, prueba el flujo). No hace falta quedarse verificando el deploy contra la VM (logs, contenedor recreado, etc.) salvo que él lo pida explícitamente — con confirmar que el push disparó el pipeline alcanza.

Se trabaja con ramas por feature/fix, mergeadas a `main` vía Pull Request (no pushear directo a `main`).

```bash
git checkout -b feature/mi-cambio     # o fix/..., chore/..., perf/...
# ... cambios y commits ...
git push -u origin feature/mi-cambio
```

Después abrir el Pull Request en GitHub (`compare & pull request`) para que lo revise el otro dev antes de mergear.

Convención de prefijos de rama (igual que en el resto de los proyectos de Cynthia):
- `feature/` — funcionalidad nueva
- `fix/` — corrección de bug
- `chore/` — tareas menores, limpieza, copy
- `perf/` — mejoras de performance

## Infraestructura de producción

- VM: alias SSH `globar-vm` (`~/.ssh/config`), Ubuntu, Docker Compose (`docker-compose.prod.yml`) con servicios `app`, `db` (Postgres 16), `db_backup`, `backup_sync` (copia a Google Drive de dumps y facturas, ver `docs/backups.md`), `caddy` (reverse proxy + TLS, `deploy/Caddyfile`, dominio via `PUBLIC_HOST`).
- CI/CD: `.github/workflows/ci.yml` — build+lint+test en cada push/PR; en push a `main`, build de imagen Docker → push a GHCR (`ghcr.io/chukita/globar`) → deploy por SSH (`deploy/deploy.sh`, hace `docker compose pull` + recreate). La imagen se compila en el runner de GitHub porque la VM tiene 1GB de RAM (no le alcanza para `next build`).
- El `.env` de la VM no está en git (`deploy.sh` hace `git reset --hard`, que no lo toca) — cualquier variable nueva hay que agregarla ahí a mano además de documentarla en `deploy/env.production.example`.

## Ambiente de test (desde 2026-10-26)

- **https://test.glob.ar**, VM aparte: alias SSH `globar-test` (`163.176.241.29`), `VM.Standard.E2.1.Micro` del free tier de Oracle (la segunda micro gratis de la cuenta, misma subnet que `globar-vm`), mismo `docker-compose.prod.yml` + Caddy. **Base propia y vacía**: no comparte datos con producción.
- **Deploy automático desde la rama `test`**: push a `test` → CI (lint, unit, E2E) → imagen `ghcr.io/chukita/globar:test` → job `deploy-test` (SSH a `test.glob.ar` con la `ORACLE_SSH_KEY` del environment `production` de GitHub — la de nivel repo es vieja y no entra a ninguna VM) → `deploy/deploy.sh`. Cada VM elige rama e imagen con `DEPLOY_BRANCH` e `IMAGE` en su `.env` (en prod no están y valen `main` / `:latest`).
- Flujo: cambios a `test`, se prueban en test.glob.ar, y después se mergea `test` → `main` para producción.
- `robots.txt` bloquea todo cuando `NOINDEX=true` (solo está en el `.env` de test; se evalúa en runtime).
- Clave de superadmin de test: en `~/CREDENCIALES-TEST.txt` de la VM (generada ahí, no está en git). `GOOGLE_*` y `BREVO_API_KEY` arrancaron vacíos: sin Brevo no salen mails (tampoco el código de verificación del alta por email); sin Google no anda ese login.
