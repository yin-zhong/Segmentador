import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App"
import "./index.css"  
import "@fontsource/lato/400.css";
import "@fontsource/lato/700.css";

// Importamos la función de calentamiento
import { warmupSegmentadorData } from "./lib/segmentadorData"

// =============================================================================
// WARM-UP INMEDIATO
// =============================================================================
// Llamamos a la función aquí, fuera del ciclo de vida de React.
// Esto asegura que el cálculo pesado comience en el milisegundo 0 
// de la ejecución del script, ganando tiempo valioso mientras React inicia.
warmupSegmentadorData();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)