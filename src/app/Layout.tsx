import { useEffect } from "react"
import { NavLink, Outlet } from "react-router-dom"
// Asegúrate de que la ruta de importación sea correcta según tu estructura de carpetas
import { warmupSegmentadorData } from "../lib/segmentadorData"

const linkBase =
  "inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors"
const linkActive = "bg-[#99D80C] text-[#404040]"
const linkInactive = "text-[#404040] hover:bg-gray-100"

export default function Layout() {
  
  // ===========================================================================
  // WARM-UP: Iniciar cálculos pesados en segundo plano al montar la App
  // ===========================================================================
  useEffect(() => {
    // Esto ejecutará fetchClientesBase() (y por ende fetchOrdenesBase()) 
    // inmediatamente, guardando el resultado en caché para cuando 
    // el usuario entre a "Activados".
    warmupSegmentadorData()
  }, [])

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b bg-white">
        <div className="mx-auto max-w-6xl px-4 py-3 flex items-center">
          {/* Marca (izquierda) */}
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="Logo"
              className="h-8 w-8 object-contain"
            />
            <div className="text-2xl font-bold tracking-tight">Martech</div>
          </div>

          {/* Nav (derecha) */}
          <nav className="ml-auto flex items-center gap-2">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              Inicio
            </NavLink>

            <NavLink
              to="/registros"
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              Registrados
            </NavLink>

            {/* Nueva sección: Activados */}
            <NavLink
              to="/activados"
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              Activados
            </NavLink>

            <NavLink
              to="/rsc"
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              RSC
            </NavLink>

            <NavLink
              to="/churn"
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              Churn
            </NavLink>

            <NavLink
              to="/rfm"
              className={({ isActive }) =>
                `${linkBase} ${isActive ? linkActive : linkInactive}`
              }
            >
              RFM
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl p-4">
        <Outlet />
      </main>
    </div>
  )
}