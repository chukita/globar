import { auth } from "@/lib/auth";
import { Sidebar } from "@/components/Sidebar";
import { getRevendedorByUserId } from "@/lib/revendedor";
import { redirect } from "next/navigation";
import { ImpersonandoBanner } from "@/components/ImpersonandoBanner";
import { NovedadComisionBanner } from "@/components/NovedadComisionBanner";
import { getConfiguracion } from "@/lib/configuracion";
import { mostrarNovedadComision } from "@/lib/novedades";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const name = session?.user?.name ?? session?.user?.email ?? "Revendedor";
  const initials = name
    .split(" ")
    .slice(0, 2)
    .map((w: string) => w[0]?.toUpperCase() ?? "")
    .join("");

  const role = session?.user?.role ?? undefined;

  // Encadenado: cuenta desactivada → falta fecha de nacimiento o el check de
  // "puedo facturar" (confirmar-facturacion) → onboarding general de glob.ar
  // pendiente (onboarding: modal de bienvenida con los links, desde donde se
  // puede ver el video + quiz o entrar directo al panel). La capacitación de cada producto
  // (agendaonline, NuMe) NO bloquea nada desde oct. 2026: aprobado el
  // onboarding, el revendedor ya comparte los links de todos los productos, y
  // esos videos/quizzes quedan opcionales en /panel/capacitacion. El resto de los datos
  // personales (DNI, teléfono, etc.) tampoco bloquean el panel — son
  // opcionales y hacen falta recién para cobrar. Quien
  // se registra por email ya cargó fecha de nacimiento y el check en /registro;
  // quien entra con Google no pasó por ese form y lo completa en
  // /panel/confirmar-facturacion. Todas estas páginas viven afuera de este
  // route group a propósito (si no, se redirigirían a sí mismas).
  if (session?.user?.id) {
    const rev = await getRevendedorByUserId(session.user.id);
    // Sesión JWT: activo=false no invalida el token ya emitido, así que hay
    // que chequearlo acá en cada render (Server Component, con DB) — la
    // sesión en sí sigue siendo válida, lo que se corta es el acceso al panel.
    if (rev && !rev.activo) {
      redirect("/panel/cuenta-desactivada");
    }
    if (!rev || !rev.puedeFacturar || !rev.fechaNacimiento) {
      redirect("/panel/confirmar-facturacion");
    }
    if (!rev.onboardingCompletedAt) {
      redirect("/panel/onboarding");
    }
  }

  const config = mostrarNovedadComision() ? await getConfiguracion() : null;

  return (
    <div className="flex flex-col min-h-screen">
      {session?.user?.impersonated && <ImpersonandoBanner nombreRevendedor={name} />}
      <div className="flex flex-col lg:flex-row flex-1 min-h-0">
        <Sidebar resellerName={name} resellerInitials={initials || "R"} role={role} />
        <div className="flex-1 min-w-0">
          {config && <NovedadComisionBanner monto={Number(config.comisionMonto)} meses={config.comisionMeses} />}
          {children}
        </div>
      </div>
    </div>
  );
}
