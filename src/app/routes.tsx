import { createBrowserRouter } from "react-router-dom"
import Layout from "./Layout"
import Home from "../pages/Home"
import Registros from "../pages/Registros"
import Activados from "../pages/Activados"
import Rsc from "../pages/Rsc"
import Churn from "../pages/Churn"
import Rfm from "../pages/Rfm"

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      { path: "registros", element: <Registros /> },
      { path: "activados", element: <Activados /> },
      { path: "rsc", element: <Rsc /> },
      { path: "churn", element: <Churn /> },
      { path: "rfm", element: <Rfm /> },
    ],
  },
])
