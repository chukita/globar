import { auth } from "@/lib/auth";
import { db } from "@/db";
import { productos } from "@/db/schema";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getRevendedorByUserId } from "@/lib/revendedor";
import { getConfiguracion } from "@/lib/configuracion";
import { getOnboardingQuizPublico } from "@/lib/onboardingQuiz";
import { fmtARS } from "@/lib/constants";
import { OnboardingClient } from "./OnboardingClient";

export default async function OnboardingPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const rev = await getRevendedorByUserId(session.user.id);
  if (rev && !rev.activo) redirect("/panel/cuenta-desactivada");
  if (!rev || !rev.puedeFacturar || !rev.fechaNacimiento) redirect("/panel/confirmar-facturacion");
  if (rev.onboardingCompletedAt) redirect("/panel/productos");

  const { comisionMeses, comisionMonto } = await getConfiguracion();
  const quiz = getOnboardingQuizPublico(comisionMeses);

  const lista = await db.select().from(productos).where(eq(productos.status, "activo"));
  const codigo = rev.codigoVentas ?? null;

  const links = lista.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    descripcion: p.descripcion ?? "",
    dominio: p.dominio,
    link: codigo ? `${p.urlRegistro}?vendedor=${codigo}` : p.urlRegistro,
  }));

  const comisionTotal = fmtARS(Number(comisionMonto) * comisionMeses);

  return (
    <div className="bg-white border border-[#E9ECEF] rounded-[20px] p-8">
      <h1 className="font-extrabold text-[24px] text-[#0C2A45] mb-1" style={{ letterSpacing: "-0.02em" }}>
        Bienvenido a glob.ar
      </h1>
      <p className="text-[14px] text-[#5B6577] mb-6">
        Antes de entrar a tu panel, mirá este video corto y respondé unas preguntas sobre cómo funciona glob.ar. Es el único paso: después ya podés compartir todos los productos.
      </p>
      <OnboardingClient quiz={quiz} links={links} comisionTotal={comisionTotal} />
    </div>
  );
}
