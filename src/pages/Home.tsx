import { Link } from "react-router-dom"

export default function Home() {
  return (
    <div className="space-y-8 p-8">
      <h1 className="text-2xl font-bold text-left">
        Segmentador – Ariztía a tu Negocio
      </h1>

      <div className="grid gap-4 sm:grid-cols-4 max-w-4xl mx-auto">
        <Link
          to="/registros"
          className="rounded-lg border p-6 bg-white text-center font-semibold hover:bg-blue-50"
        >
          Registrados
        </Link>

        <Link
          to="/activados"
          className="rounded-lg border p-6 bg-white text-center font-semibold hover:bg-blue-50"
        >
          Activados
        </Link>

        <Link
          to="/rsc"
          className="rounded-lg border p-6 bg-white text-center font-semibold hover:bg-blue-50"
        >
          RSC
        </Link>
        <Link
          to="/churn"
          className="rounded-lg border p-6 bg-white text-center font-semibold hover:bg-blue-50"
        >
          Churn
        </Link>
        <Link
          to="/rfm"
          className="rounded-lg border p-6 bg-white text-center font-semibold hover:bg-blue-50"
        >
          RFM
        </Link>
      </div>
    </div>
  )
}
