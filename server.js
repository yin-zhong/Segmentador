// server.js
// Proxy Magento con soporte de sesión (PHPSESSID) y/o Bearer.
// Ejecuta: node server.js  (idealmente junto a Vite con concurrently)

import express from "express";
import cors from "cors";
import morgan from "morgan";
import axios from "axios";
import qs from "qs";

const app = express();

// ====== ENV ======
const PORT            = Number(process.env.P_PROXY_PORT || 8787);
const MAGENTO_BASE    = (process.env.P_API_URL || "").replace(/\/+$/, "");
const BEARER          = (process.env.P_BEARER_TOKEN || "").trim();
const PHPSESSID       = (process.env.P_PHPSESSID || "").trim(); // opcional

if (!MAGENTO_BASE) {
  console.error("[proxy] ERROR: P_API_URL no está definido en .env");
  process.exit(1);
}

app.use(cors({ origin: true, credentials: true }));
app.use(morgan("tiny"));
app.use(express.json());

// Helper para construir URL a Magento (conservando querystring)
const buildTargetUrl = (path, queryObj) => {
  const qsStr = qs.stringify(queryObj, { encode: true, indices: false });
  const sep = path.startsWith("/") ? "" : "/";
  return `${MAGENTO_BASE}${sep}${path}${qsStr ? "?" + qsStr : ""}`;
};

// Cabeceras base (se añaden condicionalmente)
const baseHeaders = () => {
  const headers = {
    "Accept": "application/json",
    "Content-Type": "application/json",
  };
  if (BEARER)   headers["Authorization"] = `Bearer ${BEARER}`;
  if (PHPSESSID) headers["Cookie"]       = `PHPSESSID=${PHPSESSID}`;
  return headers;
};

// =============== RUTAS ESPECÍFICAS (comodidad) ===============
app.get("/proxy/orders/search", async (req, res) => {
  try {
    const target = buildTargetUrl(
      "/rest/default/V1/martech-ariztiacustomers/orders/search",
      req.query
    );
    const { data } = await axios.get(target, { headers: baseHeaders(), timeout: 60000 });
    return res.json(data);
  } catch (err) {
    const status = err.response?.status || 500;
    const txt = err.response?.data || err.message;
    console.error("[proxy] /proxy/orders/search error:", status, txt);
    return res.status(status).send(txt);
  }
});

app.get("/proxy/access/search", async (req, res) => {
  try {
    const target = buildTargetUrl(
      "/rest/V1/martech-ariztiacustomers/access/search",
      req.query
    );
    const { data } = await axios.get(target, { headers: baseHeaders(), timeout: 60000 });
    return res.json(data);
  } catch (err) {
    const status = err.response?.status || 500;
    const txt = err.response?.data || err.message;
    console.error("[proxy] /proxy/access/search error:", status, txt);
    return res.status(status).send(txt);
  }
});

// =============== RUTA GENÉRICA (fallback) ===============
// Permite pedir cualquier /rest/... si hiciera falta
app.use("/proxy", async (req, res) => {
  try {
    const target = buildTargetUrl(req.path.replace(/^\/proxy\/?/, "/"), req.query);
    const method = req.method.toUpperCase();
    const opts = {
      headers: baseHeaders(),
      timeout: 60000,
      validateStatus: () => true,
    };

    let resp;
    if (method === "GET") {
      resp = await axios.get(target, opts);
    } else if (method === "POST") {
      resp = await axios.post(target, req.body, opts);
    } else if (method === "PUT") {
      resp = await axios.put(target, req.body, opts);
    } else if (method === "DELETE") {
      resp = await axios.delete(target, opts);
    } else {
      return res.status(405).send("Method Not Allowed");
    }

    // Propaga status y payload tal cual
    res.status(resp.status);
    // Si Magento devolvió HTML (errores), pásalo como texto
    const ct = resp.headers["content-type"] || "";
    if (!ct.includes("application/json") && typeof resp.data === "string") {
      return res.send(resp.data);
    }
    return res.json(resp.data);
  } catch (err) {
    const status = err.response?.status || 500;
    const txt = err.response?.data || err.message;
    console.error("[proxy] /proxy/* error:", status, txt);
    return res.status(status).send(txt);
  }
});

app.listen(PORT, () => {
  console.log(`[proxy] Magento proxy escuchando en http://localhost:${PORT}`);
  console.log(`[proxy] Base: ${MAGENTO_BASE}`);
  console.log(`[proxy] Enviando headers: ${[
    BEARER ? "Authorization: Bearer *****" : null,
    PHPSESSID ? "Cookie: PHPSESSID=****" : null
  ].filter(Boolean).join(" , ") || "(ninguno)"}`);
});
