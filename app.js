// =====================================================================
// Asistente · web app (sin frameworks, conectada a Supabase)
// =====================================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { CONFIG } from "./config.js";
import { parsearTarea } from "./lib/parse.js";
import { localAUtc, partesLocales, sumarDias, textoCuando, textoHora, textoMinutos } from "./lib/tiempo.js";

const TZ = CONFIG.ZONA_HORARIA;
const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const estado = {
  usuario: null,
  seccion: (location.hash.slice(1) in { ahora: 1, agenda: 1, tareas: 1, compras: 1, proyectos: 1, mas: 1 } && location.hash.slice(1))
    || localStorage.getItem("seccion") || "ahora",
  filtroTareas: "pendientes",
  proyectos: [],
};

const TITULOS = { ahora: "Ahora", agenda: "Agenda", tareas: "Tareas", compras: "Compras", proyectos: "Proyectos", mas: "Más" };

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("ver");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("ver"), 2200);
}

async function q(promesa) {
  const { data, error } = await promesa;
  if (error) { console.error(error); toast("⚠️ " + error.message); throw error; }
  return data;
}

const ahora = () => new Date();
const hoyLocal = () => partesLocales(ahora(), TZ).fecha;
const inicioDia = (fecha) => localAUtc(fecha, "00:00", TZ);

// datetime-local <-> ISO (en la zona del Asistente)
function aInputFecha(iso) {
  if (!iso) return "";
  const p = partesLocales(new Date(iso), TZ);
  return `${p.fecha}T${p.hora}`;
}
function deInputFecha(v) {
  if (!v) return null;
  const [f, h] = v.split("T");
  return localAUtc(f, h || "09:00", TZ).toISOString();
}

function reloj(min) {
  const s = Math.max(0, Math.floor(min * 60));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0");
}

function proyecto(id) { return estado.proyectos.find((p) => p.id === id); }

// ---------------------------------------------------------------------
// Sesión
// ---------------------------------------------------------------------
async function iniciar() {
  if (CONFIG.SUPABASE_URL.includes("TU-PROYECTO")) {
    $("#login").classList.remove("oculto");
    $("#login-msg").innerHTML = "⚙️ Falta configurar <b>web/config.js</b> (ver PENDIENTES.md, paso 3).";
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  sb.auth.onAuthStateChange((_e, s) => { if (s?.user && !estado.usuario) entrar(s.user); });
  if (session?.user) entrar(session.user);
  else $("#login").classList.remove("oculto");
}

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const crear = e.submitter?.value === "crear";
  const email = $("#login-email").value.trim();
  const password = $("#login-clave").value;
  const msg = $("#login-msg");
  msg.textContent = "⏳ " + (crear ? "Creando la cuenta…" : "Entrando…");
  const { data, error } = crear
    ? await sb.auth.signUp({ email, password })
    : await sb.auth.signInWithPassword({ email, password });
  if (error) {
    const m = error.message.toLowerCase();
    msg.textContent = "⚠️ " + (
      m.includes("invalid login") ? "Mail o contraseña incorrectos." :
      m.includes("already registered") ? "Esa cuenta ya existe: tocá Entrar." :
      m.includes("signups not allowed") || m.includes("signup is disabled") ? "No se pueden crear cuentas nuevas: tocá Entrar." :
      m.includes("password") ? "La contraseña tiene que tener al menos 8 caracteres." :
      error.message);
    return;
  }
  if (crear && !data.session) { msg.textContent = "📬 Cuenta creada. Revisá tu mail para confirmarla y después tocá Entrar."; return; }
  msg.textContent = "";
  if (data.user) entrar(data.user);
});

async function entrar(usuario) {
  if (estado.usuario) return; // ya entró (evita cargar dos veces)
  estado.usuario = usuario;
  // Clave pública de notificaciones: la da Supabase (se genera sola en el servidor)
  try { const { data } = await sb.rpc("vapid_publica"); if (data) CONFIG.VAPID_PUBLICA = data; } catch { /* sin clave todavía */ }
  $("#login").classList.add("oculto");
  $("#app").classList.remove("oculto");
  await cargarProyectos();
  ir(estado.seccion);
}

async function cargarProyectos() {
  estado.proyectos = await q(sb.from("proyectos").select("*").eq("archivado", false).order("nombre"));
}

// ---------------------------------------------------------------------
// Navegación
// ---------------------------------------------------------------------
$$(".pestanas button").forEach((b) => b.addEventListener("click", () => ir(b.dataset.sec)));

function ir(sec) {
  estado.seccion = sec;
  localStorage.setItem("seccion", sec);
  $$(".pestanas button").forEach((b) => b.classList.toggle("activa", b.dataset.sec === sec));
  $("#titulo-seccion").textContent = TITULOS[sec];
  render();
}

let renderando = false;
async function render() {
  if (renderando) return;
  renderando = true;
  try {
    const fn = { ahora: vistaAhora, agenda: vistaAgenda, tareas: vistaTareas, compras: vistaCompras, proyectos: vistaProyectos, mas: vistaMas }[estado.seccion];
    $("#contenido").innerHTML = await fn();
    enlazar();
  } catch (e) {
    console.error(e);
    $("#contenido").innerHTML = `<p class="vacio">⚠️ No pude cargar. Revisá la conexión.</p>`;
  } finally {
    renderando = false;
  }
}

document.addEventListener("visibilitychange", () => { if (!document.hidden && estado.usuario) render(); });

// ---------------------------------------------------------------------
// Componentes
// ---------------------------------------------------------------------
function cargaRapida(placeholder = "Nueva tarea: mañana 18hs llamar al contador 20m #proyecto") {
  return `<form class="rapida" data-accion="rapida">
      <input name="texto" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="done">
      <button class="btn primario" type="submit">+</button>
    </form><div class="vista-previa" id="vista-previa"></div>`;
}

function itemTarea(t, { botonEmpezar = true } = {}) {
  const atrasada = t.estado === "pendiente" && t.vence && new Date(t.vence) < ahora();
  const pr = proyecto(t.proyecto_id);
  const meta = [
    t.vence ? `🗓️ ${textoCuando(t.vence, ahora(), TZ).replace(" 23:59", "")}` : "",
    t.estimado_min ? `⏱️ ${textoMinutos(t.estimado_min)}` : "",
    pr ? `<span><span class="punto" style="background:${esc(pr.color)}"></span> ${esc(pr.nombre)}</span>` : "",
    t.origen === "gmail" ? "📧" : t.origen === "telegram" ? "💬" : "",
    t.postergaciones >= 3 ? `🐢 ×${t.postergaciones}` : "",
  ].filter(Boolean).map((m) => `<span>${m}</span>`).join("");
  const clases = ["item", t.estado === "hecha" ? "hecha" : "", atrasada ? "atrasada" : t.prioridad === 1 ? "urgente" : ""].join(" ");
  return `<div class="${clases}">
      <button class="check ${t.estado === "hecha" ? "marcado" : ""}" data-accion="toggle" data-id="${t.id}" aria-label="Hecha">✓</button>
      <div class="cuerpo" data-accion="editar" data-id="${t.id}">
        <div class="t">${t.estado === "en_curso" ? "▶️ " : ""}${esc(t.titulo)}</div>
        ${meta ? `<div class="meta">${meta}</div>` : ""}
      </div>
      ${botonEmpezar && t.estado !== "hecha" ? `<button class="icono" data-accion="empezar" data-id="${t.id}" aria-label="Empezar">▶️</button>` : ""}
    </div>`;
}

// ---------------------------------------------------------------------
// Ahora
// ---------------------------------------------------------------------
let intervaloReloj = null;

async function vistaAhora() {
  const hoy = hoyLocal();
  const manana = inicioDia(sumarDias(hoy, 1)).toISOString();
  const [sesion, tareas, eventos] = await Promise.all([
    q(sb.from("sesiones").select("id,inicio,extra_min,tarea_id,tareas(titulo,estimado_min)").is("fin", null).maybeSingle()),
    q(sb.from("tareas").select("*").in("estado", ["pendiente", "en_curso"]).lt("vence", manana).order("prioridad").order("vence")),
    q(sb.from("eventos").select("*").or(`fin.gte.${ahora().toISOString()},and(fin.is.null,inicio.gte.${ahora().toISOString()})`).lt("inicio", manana).order("inicio").limit(6)),
  ]);

  let previo = 0;
  if (sesion) {
    const prev = await q(sb.from("sesiones").select("inicio,fin").eq("tarea_id", sesion.tarea_id).not("fin", "is", null));
    previo = prev.reduce((a, s) => a + (new Date(s.fin) - new Date(s.inicio)) / 60000, 0);
  }

  clearInterval(intervaloReloj);
  let html = "";
  if (CONFIG.VAPID_PUBLICA && (!("Notification" in window) || Notification.permission !== "granted" || !(await suscripcionActual()))) {
    html += `<div class="tarjeta" data-accion="ir-mas" style="cursor:pointer;margin-bottom:10px;border-color:var(--alerta)">
      🔔 <b>Activá las notificaciones</b> para que te avise aunque la app esté cerrada. <span class="tenue">Tocá acá →</span></div>`;
  }
  html += cargaRapida();

  if (sesion) {
    const est = (sesion.tareas.estimado_min || 0) + (sesion.extra_min || 0);
    html += `<h2>En curso</h2>
      <div class="tarjeta en-curso" id="en-curso" data-inicio="${sesion.inicio}" data-previo="${previo}" data-est="${est}">
        <div>${esc(sesion.tareas.titulo)}</div>
        <div class="reloj" id="reloj">0:00</div>
        ${est ? `<div class="barra-progreso" id="progreso"><div></div></div><div class="tenue" id="resto"></div>` : `<div class="tenue">Sin tiempo estimado</div>`}
        <div class="fila" style="margin-top:12px">
          <button class="btn ok" data-accion="terminar" data-id="${sesion.tarea_id}">✅ Terminé</button>
          <button class="btn" data-accion="pausar">⏸️ Pausar</button>
        </div>
      </div>`;
    intervaloReloj = setInterval(actualizarReloj, 1000);
    setTimeout(actualizarReloj, 0);
  }

  const proximos = eventos;
  if (proximos.length) {
    html += `<h2>Próximo</h2>` + proximos.map((e) => `<div class="evento ${e.origen}">
        <span class="h">${e.todo_el_dia ? "Todo el día" : textoHora(e.inicio, TZ) + (e.fin ? "–" + textoHora(e.fin, TZ) : "")}</span>
        <span>${esc(e.titulo)}</span></div>`).join("");
  }

  const pendientes = tareas.filter((t) => t.estado !== "en_curso");
  const atrasadas = pendientes.filter((t) => new Date(t.vence) < inicioDia(hoy));
  const deHoy = pendientes.filter((t) => new Date(t.vence) >= inicioDia(hoy));
  const totalMin = deHoy.reduce((a, t) => a + (t.estimado_min || 0), 0);

  if (atrasadas.length) html += `<h2>Atrasadas (${atrasadas.length})</h2><div class="lista">${atrasadas.map((t) => itemTarea(t)).join("")}</div>`;
  html += `<h2>Hoy ${deHoy.length ? `(${deHoy.length}${totalMin ? ` · ~${textoMinutos(totalMin)}` : ""})` : ""}</h2>`;
  html += deHoy.length ? `<div class="lista">${deHoy.map((t) => itemTarea(t)).join("")}</div>`
    : `<p class="vacio">🎉 Nada para hoy. Cargá algo arriba o mirá <b>Tareas</b>.</p>`;
  return html;
}

function actualizarReloj() {
  const c = $("#en-curso");
  if (!c) return clearInterval(intervaloReloj);
  const min = Number(c.dataset.previo) + (Date.now() - new Date(c.dataset.inicio)) / 60000;
  $("#reloj").textContent = reloj(min);
  const est = Number(c.dataset.est);
  if (est) {
    const pct = (min / est) * 100;
    const barra = $("#progreso");
    barra.firstElementChild.style.width = Math.min(pct, 100) + "%";
    barra.classList.toggle("pasado", pct >= 100);
    barra.classList.toggle("cerca", pct >= 80 && pct < 100);
    $("#resto").textContent = pct < 100 ? `Te quedan ${textoMinutos(est - min)} de ${textoMinutos(est)}`
      : `Te pasaste ${textoMinutos(min - est)} (estimaste ${textoMinutos(est)})`;
  }
}

// ---------------------------------------------------------------------
// Agenda (7 días)
// ---------------------------------------------------------------------
async function vistaAgenda() {
  const hoy = hoyLocal();
  const desde = inicioDia(hoy).toISOString();
  const hasta = inicioDia(sumarDias(hoy, 7)).toISOString();
  const [eventos, tareas] = await Promise.all([
    q(sb.from("eventos").select("*").gte("inicio", desde).lt("inicio", hasta).order("inicio")),
    q(sb.from("tareas").select("*").in("estado", ["pendiente", "en_curso"]).gte("vence", desde).lt("vence", hasta).order("vence")),
  ]);
  const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  let html = `<div class="fila" style="margin:6px 0"><button class="btn chico" data-accion="nuevo-evento">+ Evento</button><span></span></div>`;
  for (let i = 0; i < 7; i++) {
    const f = sumarDias(hoy, i);
    const ini = inicioDia(f), fin = inicioDia(sumarDias(f, 1));
    const items = [
      ...eventos.filter((e) => new Date(e.inicio) >= ini && new Date(e.inicio) < fin).map((e) => ({
        orden: e.todo_el_dia ? 0 : new Date(e.inicio).getTime(), clase: e.origen,
        h: e.todo_el_dia ? "Todo el día" : textoHora(e.inicio, TZ) + (e.fin ? "–" + textoHora(e.fin, TZ) : ""),
        t: esc(e.titulo), id: e.origen === "app" ? e.id : null,
      })),
      ...tareas.filter((t) => new Date(t.vence) >= ini && new Date(t.vence) < fin).map((t) => {
        const h = textoHora(t.vence, TZ);
        return { orden: new Date(t.vence).getTime(), clase: "tarea", h: h === "23:59" ? "En el día" : h, t: "✅ " + esc(t.titulo), tarea: t.id };
      }),
    ].sort((a, b) => a.orden - b.orden);
    const p = partesLocales(ini, TZ);
    const nombre = i === 0 ? "Hoy" : i === 1 ? "Mañana" : DIAS[p.dow];
    html += `<div class="dia"><h3>${nombre} <small>${p.d}/${p.m}</small></h3>` +
      (items.length ? items.map((x) => `<div class="evento ${x.clase}" ${x.tarea ? `data-accion="editar" data-id="${x.tarea}"` : x.id ? `data-accion="borrar-evento" data-id="${x.id}"` : ""}>
        <span class="h">${x.h}</span><span>${x.t}</span></div>`).join("") : `<div class="tenue">Libre</div>`) + `</div>`;
  }
  return html;
}

// ---------------------------------------------------------------------
// Tareas
// ---------------------------------------------------------------------
async function vistaTareas() {
  const f = estado.filtroTareas;
  let consulta = sb.from("tareas").select("*");
  if (f === "pendientes") consulta = consulta.in("estado", ["pendiente", "en_curso"]).order("vence", { ascending: true, nullsFirst: false });
  else if (f === "sin-fecha") consulta = consulta.in("estado", ["pendiente", "en_curso"]).is("vence", null).order("creado", { ascending: false });
  else if (f === "hechas") consulta = consulta.eq("estado", "hecha").order("hecha_en", { ascending: false }).limit(50);
  else consulta = consulta.in("estado", ["pendiente", "en_curso"]).eq("proyecto_id", f).order("vence", { ascending: true, nullsFirst: false });
  const tareas = await q(consulta);

  const filtros = [["pendientes", "Pendientes"], ["sin-fecha", "Sin fecha"], ["hechas", "Hechas"],
    ...estado.proyectos.map((p) => [p.id, p.nombre])];
  return cargaRapida() +
    `<div class="filtros">${filtros.map(([k, n]) => `<button data-accion="filtro" data-id="${k}" class="${k === f ? "activa" : ""}">${esc(n)}</button>`).join("")}</div>` +
    (tareas.length ? `<div class="lista">${tareas.map((t) => itemTarea(t)).join("")}</div>` : `<p class="vacio">No hay tareas acá.</p>`);
}

async function editarTarea(id) {
  const t = id ? await q(sb.from("tareas").select("*").eq("id", id).single()) : { titulo: "", prioridad: 2 };
  const cats = await q(sb.from("tareas").select("categoria").not("categoria", "is", null).limit(200));
  const categorias = [...new Set(cats.map((c) => c.categoria))];
  abrirModal(`
    <h3>${id ? "Editar tarea" : "Nueva tarea"}</h3>
    <label>Título<input name="titulo" value="${esc(t.titulo)}" required></label>
    <div class="grilla2">
      <label>Para cuándo<input type="datetime-local" name="vence" value="${aInputFecha(t.vence)}"></label>
      <label>Avisarme<input type="datetime-local" name="recordar_en" value="${aInputFecha(t.recordar_en)}"></label>
    </div>
    <div class="grilla2">
      <label>Tiempo estimado (min)<input type="number" min="1" name="estimado_min" value="${t.estimado_min ?? ""}" inputmode="numeric"></label>
      <label>Prioridad<select name="prioridad">
        <option value="1" ${t.prioridad === 1 ? "selected" : ""}>🔴 Alta</option>
        <option value="2" ${t.prioridad === 2 ? "selected" : ""}>Normal</option>
        <option value="3" ${t.prioridad === 3 ? "selected" : ""}>Baja</option></select></label>
    </div>
    <div class="tenue" id="sugerido"></div>
    <div class="grilla2">
      <label>Proyecto<select name="proyecto_id"><option value="">—</option>
        ${estado.proyectos.map((p) => `<option value="${p.id}" ${p.id === t.proyecto_id ? "selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></label>
      <label>Tipo (para aprender tus tiempos)<input name="categoria" list="cats" value="${esc(t.categoria ?? "")}" placeholder="mails, código, trámites…">
        <datalist id="cats">${categorias.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
    </div>
    <label>Notas<textarea name="notas" rows="3">${esc(t.notas ?? "")}</textarea></label>
    ${t.postergaciones >= 3 ? `<p class="tenue">🐢 La postergaste ${t.postergaciones} veces. ¿La partís en pasos más chicos?</p>` : ""}
    <div class="fila">
      ${id ? `<button type="button" class="btn peligro" data-m="borrar">Borrar</button>` : ""}
      <button type="button" class="btn" data-m="cancelar">Cancelar</button>
      <button type="submit" class="btn primario" value="guardar">Guardar</button>
    </div>`, async (form, boton) => {
    if (boton === "borrar") {
      if (!confirm("¿Borrar esta tarea?")) return false;
      await q(sb.from("tareas").delete().eq("id", id));
      toast("🗑️ Borrada");
      return true;
    }
    const d = Object.fromEntries(new FormData(form));
    const fila = {
      titulo: d.titulo.trim(),
      vence: deInputFecha(d.vence),
      recordar_en: deInputFecha(d.recordar_en) ?? (d.vence && d.vence.slice(11) !== "23:59" ? deInputFecha(d.vence) : null),
      estimado_min: d.estimado_min ? Number(d.estimado_min) : null,
      prioridad: Number(d.prioridad),
      proyecto_id: d.proyecto_id || null,
      categoria: d.categoria.trim() || null,
      notas: d.notas.trim() || null,
    };
    if (id) await q(sb.from("tareas").update(fila).eq("id", id));
    else await q(sb.from("tareas").insert(fila));
    toast("💾 Guardada");
    return true;
  });

  // Estimado sugerido según tu historial
  const mod = $("#modal-cuerpo");
  const sugerir = async () => {
    const est = Number(mod.estimado_min.value);
    if (!est) { $("#sugerido").textContent = ""; return; }
    const { data } = await sb.rpc("estimado_sugerido", { p_categoria: mod.categoria.value || null, p_estimado: est });
    $("#sugerido").textContent = data && data !== est ? `💡 Según tu historial con "${mod.categoria.value || "sin categoría"}", vas a tardar ~${textoMinutos(data)}.` : "";
  };
  mod.estimado_min.addEventListener("change", sugerir);
  mod.categoria.addEventListener("change", sugerir);
  sugerir();
}

async function crearRapida(texto) {
  const t = parsearTarea(texto, ahora(), TZ);
  let proyecto_id = null;
  if (t.proyecto) {
    let pr = estado.proyectos.find((p) => p.nombre.toLowerCase() === t.proyecto.toLowerCase());
    if (!pr) { pr = await q(sb.from("proyectos").insert({ nombre: t.proyecto }).select().single()); await cargarProyectos(); }
    proyecto_id = pr.id;
  }
  await q(sb.from("tareas").insert({
    titulo: t.titulo, vence: t.vence, recordar_en: t.recordar_en, estimado_min: t.estimado_min,
    prioridad: t.prioridad, proyecto_id,
  }));
  toast("📝 Anotada");
}

function vistaPrevia(texto) {
  if (!texto.trim()) return "";
  const t = parsearTarea(texto, ahora(), TZ);
  return [
    `“${esc(t.titulo)}”`,
    t.vence ? `🗓️ ${textoCuando(t.vence, ahora(), TZ).replace(" 23:59", "")}` : "",
    t.recordar_en ? `🔔 ${textoCuando(t.recordar_en, ahora(), TZ)}` : "",
    t.estimado_min ? `⏱️ ${textoMinutos(t.estimado_min)}` : "",
    t.proyecto ? `📁 ${esc(t.proyecto)}` : "",
    t.prioridad === 1 ? "🔴" : "",
  ].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------
async function vistaCompras() {
  const items = await q(sb.from("compras").select("*").order("comprado").order("creado"));
  const pend = items.filter((i) => !i.comprado), hechos = items.filter((i) => i.comprado);
  const fila = (i) => `<div class="item ${i.comprado ? "hecha" : ""}">
      <button class="check ${i.comprado ? "marcado" : ""}" data-accion="comprar" data-id="${i.id}" data-v="${!i.comprado}">✓</button>
      <div class="cuerpo"><div class="t">${esc(i.item)}${i.cantidad ? ` <span class="chip">${esc(i.cantidad)}</span>` : ""}</div></div>
    </div>`;
  return `<form class="rapida" data-accion="compra-nueva">
      <input name="item" placeholder="Yerba, leche x2, pilas…" autocomplete="off" enterkeyhint="done">
      <button class="btn primario">+</button></form>
    <p class="tenue">Separá con comas para cargar varias. También desde Telegram: <code>/compra yerba</code></p>
    ${pend.length ? `<div class="lista">${pend.map(fila).join("")}</div>` : `<p class="vacio">🛒 Lista vacía</p>`}
    ${hechos.length ? `<h2>Ya comprado</h2><div class="lista">${hechos.map(fila).join("")}</div>
      <p><button class="btn chico peligro" data-accion="limpiar-compras">Borrar lo comprado</button></p>` : ""}`;
}

// ---------------------------------------------------------------------
// Proyectos
// ---------------------------------------------------------------------
async function vistaProyectos() {
  const [tareas, semana] = await Promise.all([
    q(sb.from("tareas").select("proyecto_id,estado").in("estado", ["pendiente", "en_curso"])),
    q(sb.from("v_semana_proyectos").select("*")),
  ]);
  const cuenta = (id) => tareas.filter((t) => t.proyecto_id === id).length;
  const minutos = (n) => semana.find((s) => s.proyecto === n)?.minutos || 0;
  return `<form class="rapida" data-accion="proyecto-nuevo">
      <input name="nombre" placeholder="Nuevo proyecto" autocomplete="off">
      <input name="color" type="color" value="#7c5cff" style="max-width:56px;padding:4px">
      <button class="btn primario">+</button></form>
    <div class="lista">${estado.proyectos.map((p) => `<div class="item">
        <span class="punto" style="background:${esc(p.color)};width:14px;height:14px"></span>
        <div class="cuerpo" data-accion="filtrar-proyecto" data-id="${p.id}">
          <div class="t">${esc(p.nombre)}</div>
          <div class="meta"><span>${cuenta(p.id)} pendientes</span><span>⏱️ ${textoMinutos(minutos(p.nombre))} esta semana</span></div>
        </div>
        <button class="icono" data-accion="archivar" data-id="${p.id}" title="Archivar">🗄️</button>
      </div>`).join("") || `<p class="vacio">Sin proyectos. En una tarea podés poner <b>#nombre</b> y se crea solo.</p>`}</div>`;
}

// ---------------------------------------------------------------------
// Más: Telegram, horarios, hábitos, turnos, estadísticas
// ---------------------------------------------------------------------
async function vistaMas() {
  const uid = estado.usuario.id;
  const [perfil, habitos, registros, patron, aprendizaje, semana] = await Promise.all([
    q(sb.from("perfil").select("*").eq("user_id", uid).maybeSingle()),
    q(sb.from("habitos").select("*").order("hora", { nullsFirst: false })),
    q(sb.from("habito_registros").select("habito_id,fecha").gte("fecha", sumarDias(hoyLocal(), -6))),
    q(sb.from("turnos_patron").select("*").maybeSingle()),
    q(sb.from("v_aprendizaje").select("*").order("tareas", { ascending: false })),
    q(sb.from("v_semana_proyectos").select("*").order("minutos", { ascending: false })),
  ]);
  const codigo = uid.replace(/-/g, "").slice(0, 8).toUpperCase();
  const hoy = hoyLocal();
  const dow = partesLocales(ahora(), TZ).dow;
  const LETRAS = ["D", "L", "M", "X", "J", "V", "S"];
  const ciclo = patron?.ciclo ?? [
    { nombre: "Mañana", inicio: "06:00", fin: "14:00" }, { nombre: "Mañana", inicio: "06:00", fin: "14:00" },
    { nombre: "Tarde", inicio: "14:00", fin: "22:00" }, { nombre: "Tarde", inicio: "14:00", fin: "22:00" },
    { nombre: "Franco" }, { nombre: "Franco" },
  ];
  const totalSemana = semana.reduce((a, s) => a + s.minutos, 0);

  return `
  <h2>Notificaciones</h2>
  <div class="tarjeta" id="tarjeta-notif">${await tarjetaNotificaciones()}</div>

  ${CONFIG.TELEGRAM_BOT ? `<h2>Telegram</h2>
  <div class="tarjeta">
    ${perfil?.telegram_chat_id ? `✅ Vinculado. Te llegan los avisos también al bot.` : `
      1. Abrí el bot: <a href="https://t.me/${esc(CONFIG.TELEGRAM_BOT)}" target="_blank" style="color:var(--acento)">@${esc(CONFIG.TELEGRAM_BOT)}</a><br>
      2. Tocá <b>Iniciar</b> y mandale:<br><code class="grande">/vincular ${codigo}</code>`}
  </div>` : ""}

  <h2>Horarios</h2>
  <form class="tarjeta" data-accion="guardar-perfil" style="display:grid;gap:10px">
    <div class="grilla2">
      <label>Resumen de la mañana<input type="time" name="hora_resumen" value="${(perfil?.hora_resumen ?? "07:00").slice(0, 5)}"></label>
      <label>Cierre del día<input type="time" name="hora_revision" value="${(perfil?.hora_revision ?? "22:00").slice(0, 5)}"></label>
      <label>No molestar desde<input type="time" name="silencio_desde" value="${(perfil?.silencio_desde ?? "").slice(0, 5)}"></label>
      <label>hasta<input type="time" name="silencio_hasta" value="${(perfil?.silencio_hasta ?? "").slice(0, 5)}"></label>
    </div>
    <label>Etiqueta de Gmail que se convierte en tarea<input name="gmail_etiqueta" value="${esc(perfil?.gmail_etiqueta ?? "Asistente")}"></label>
    <button class="btn primario">Guardar</button>
  </form>

  <h2>Hábitos</h2>
  <div class="lista">${habitos.map((h) => {
    const hechoHoy = registros.some((r) => r.habito_id === h.id && r.fecha === hoy);
    const racha = registros.filter((r) => r.habito_id === h.id).length;
    const tocaHoy = h.dias.includes(dow);
    return `<div class="item ${hechoHoy ? "hecha" : ""}">
      <button class="check ${hechoHoy ? "marcado" : ""}" data-accion="habito" data-id="${h.id}" data-v="${!hechoHoy}" ${tocaHoy ? "" : "disabled style='opacity:.3'"}>✓</button>
      <div class="cuerpo" data-accion="editar-habito" data-id="${h.id}"><div class="t">${esc(h.nombre)}</div>
        <div class="meta"><span>${h.dias.length === 7 ? "Todos los días" : h.dias.map((d) => LETRAS[d]).join(" ")}</span>
        ${h.hora ? `<span>🔔 ${h.hora.slice(0, 5)}</span>` : ""}<span>${racha}/7 esta semana</span></div></div></div>`;
  }).join("") || `<p class="vacio">Sin hábitos todavía.</p>`}</div>
  <p><button class="btn chico" data-accion="editar-habito">+ Hábito</button></p>

  <h2>Turnos rotativos</h2>
  <form class="tarjeta" data-accion="guardar-turnos" style="display:grid;gap:10px">
    <p class="tenue" style="margin:0">Cargá tu ciclo una vez (ej. 2 mañana, 2 tarde, 2 franco) y la agenda se arma sola. Dejá vacío el horario en los francos.</p>
    <label>El día 1 del ciclo fue / es<input type="date" name="fecha_inicio" value="${patron?.fecha_inicio ?? hoy}" required></label>
    <div class="ciclo-fila tenue" style="margin:0"><span></span><span>Nombre</span><span>Entra</span><span>Sale</span></div><div id="ciclo">${ciclo.map((c, i) => filaCiclo(c, i)).join("")}</div>
    <div class="fila"><button type="button" class="btn chico" data-accion="ciclo-mas">+ Día</button>
      <button type="button" class="btn chico" data-accion="ciclo-menos">− Día</button></div>
    <button class="btn primario">Guardar y generar agenda</button>
  </form>

  <h2>Tus tiempos</h2>
  <div class="estad">
    <div class="tarjeta"><b>${textoMinutos(totalSemana)}</b><span class="tenue">cronometrado 7 días</span></div>
    <div class="tarjeta"><b>${aprendizaje.reduce((a, x) => a + Number(x.tareas), 0)}</b><span class="tenue">tareas medidas</span></div>
    <div class="tarjeta"><b>${aprendizaje.length ? (aprendizaje.reduce((a, x) => a + Number(x.factor) * Number(x.tareas), 0) / aprendizaje.reduce((a, x) => a + Number(x.tareas), 0)).toFixed(1) + "×" : "—"}</b><span class="tenue">real vs estimado</span></div>
  </div>
  ${semana.length ? `<div class="tarjeta" style="margin-top:8px">${semana.map((s) => `
    <div style="margin:6px 0"><div class="fila"><span>${esc(s.proyecto)}</span><span class="tenue" style="text-align:right">${textoMinutos(s.minutos)}</span></div>
    <div class="barra-h" style="width:${Math.max(4, (s.minutos / semana[0].minutos) * 100)}%"></div></div>`).join("")}</div>` : ""}
  ${aprendizaje.length ? `<table style="margin-top:8px"><tr><th>Tipo</th><th>Tareas</th><th>Promedio</th><th>Factor</th></tr>
    ${aprendizaje.map((a) => `<tr><td>${esc(a.categoria)}</td><td>${a.tareas}</td><td>${textoMinutos(a.promedio_real_min)}</td>
      <td style="color:${a.factor > 1.2 ? "var(--peligro)" : a.factor < 0.9 ? "var(--ok)" : "inherit"}">${a.factor}×</td></tr>`).join("")}</table>
    <p class="tenue">Factor 1.5× = tardás 50% más de lo que estimás. Con 3 tareas o más de un tipo, la app te sugiere el tiempo real.</p>`
    : `<p class="tenue">Cuando termines tareas con tiempo estimado y cronómetro, acá vas a ver cuánto tardás de verdad.</p>`}

  <h2>Cuenta</h2>
  <p class="tenue">${esc(estado.usuario.email)}</p>
  <button class="btn peligro" data-accion="salir">Cerrar sesión</button>`;
}

function filaCiclo(c, i) {
  return `<div class="ciclo-fila">
    <span class="tenue">Día ${i + 1}</span>
    <input name="c_nombre" value="${esc(c.nombre ?? "")}" placeholder="Mañana / Franco">
    <input name="c_inicio" type="time" value="${c.inicio ?? ""}" aria-label="Entra">
    <input name="c_fin" type="time" value="${c.fin ?? ""}" aria-label="Sale"></div>`;
}

async function editarHabito(id) {
  const h = id ? await q(sb.from("habitos").select("*").eq("id", id).single()) : { nombre: "", dias: [0, 1, 2, 3, 4, 5, 6], hora: null };
  const LETRAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  abrirModal(`<h3>${id ? "Editar hábito" : "Nuevo hábito"}</h3>
    <label>Nombre<input name="nombre" value="${esc(h.nombre)}" required placeholder="Tomar agua, leer 20 min…"></label>
    <div class="filtros">${LETRAS.map((l, i) => `<label style="display:flex;gap:4px;align-items:center;color:var(--texto)">
      <input type="checkbox" name="dia" value="${i}" ${h.dias.includes(i) ? "checked" : ""} style="width:auto">${l}</label>`).join("")}</div>
    <label>Avisarme a las (opcional)<input type="time" name="hora" value="${(h.hora ?? "").slice(0, 5)}"></label>
    <div class="fila">${id ? `<button type="button" class="btn peligro" data-m="borrar">Borrar</button>` : ""}
      <button type="button" class="btn" data-m="cancelar">Cancelar</button>
      <button class="btn primario" value="guardar">Guardar</button></div>`, async (form, boton) => {
    if (boton === "borrar") { await q(sb.from("habitos").delete().eq("id", id)); return true; }
    const fd = new FormData(form);
    const fila = { nombre: fd.get("nombre").trim(), dias: fd.getAll("dia").map(Number), hora: fd.get("hora") || null };
    if (!fila.dias.length) { toast("Elegí al menos un día"); return false; }
    if (id) await q(sb.from("habitos").update(fila).eq("id", id)); else await q(sb.from("habitos").insert(fila));
    return true;
  });
}

async function nuevoEvento() {
  abrirModal(`<h3>Nuevo evento</h3>
    <label>Título<input name="titulo" required></label>
    <div class="grilla2"><label>Empieza<input type="datetime-local" name="inicio" required></label>
    <label>Termina<input type="datetime-local" name="fin"></label></div>
    <p class="tenue">Para que también esté en Google Calendar, crealo allá: se trae solo cada 10 min.</p>
    <div class="fila"><button type="button" class="btn" data-m="cancelar">Cancelar</button><button class="btn primario">Guardar</button></div>`,
  async (form) => {
    const d = Object.fromEntries(new FormData(form));
    await q(sb.from("eventos").insert({ titulo: d.titulo, inicio: deInputFecha(d.inicio), fin: deInputFecha(d.fin) }));
    return true;
  });
}


// ---------------------------------------------------------------------
// Notificaciones de la web (Web Push)
// ---------------------------------------------------------------------
const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function nombreDispositivo() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Windows/.test(ua)) return "PC Windows";
  if (/Mac/.test(ua)) return "Mac";
  return "Otro";
}

async function suscripcionActual() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  // Si el service worker no está listo en 3 s, seguimos sin bloquear la pantalla
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 3000))]);
  return reg ? reg.pushManager.getSubscription() : null;
}

async function tarjetaNotificaciones() {
  if (!CONFIG.VAPID_PUBLICA) return `⏳ El servidor todavía está preparando las notificaciones. Probá de nuevo en un par de minutos.`;
  if (esIOS && !instalada) {
    return `📲 En iPhone las notificaciones funcionan solo con la app <b>agregada a la pantalla de inicio</b>:<br>
      1. Tocá <b>Compartir</b> (cuadrado con flecha ↑) abajo en Safari.<br>
      2. <b>Agregar a inicio</b> → <b>Agregar</b>.<br>
      3. Abrí el Asistente desde el ícono nuevo y volvé a esta sección.`;
  }
  if (!("PushManager" in window) || !("Notification" in window)) return `😕 Este navegador no soporta notificaciones.`;
  if (Notification.permission === "denied") {
    return esIOS
      ? `🔕 Están bloqueadas. Activalas en <b>Ajustes</b> → <b>Notificaciones</b> → <b>Asistente</b> → <b>Permitir notificaciones</b>.`
      : `🔕 Están bloqueadas. Tocá el candado 🔒 a la izquierda de la dirección → <b>Notificaciones</b> → <b>Permitir</b>, y recargá.`;
  }
  const sub = await suscripcionActual();
  const { count } = await sb.from("push_suscripciones").select("id", { count: "exact", head: true });
  if (sub && Notification.permission === "granted") {
    return `✅ Activadas en este dispositivo (${nombreDispositivo()}). Dispositivos con avisos: ${count ?? 1}.
      <div class="fila" style="margin-top:10px">
        <button class="btn chico" data-accion="notif-prueba">🔔 Mandar prueba</button>
        <button class="btn chico peligro" data-accion="notif-desactivar">Desactivar acá</button></div>`;
  }
  return `Activá los avisos en este dispositivo: te llegan aunque la app esté cerrada.
    <p><button class="btn primario" data-accion="notif-activar">🔔 Activar notificaciones</button></p>
    ${count ? `<p class="tenue">Ya tenés ${count} dispositivo(s) con avisos.</p>` : ""}`;
}

function claveServidor() {
  const b = atob(CONFIG.VAPID_PUBLICA.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((CONFIG.VAPID_PUBLICA.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function activarNotificaciones() {
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") { toast("🔕 No diste permiso"); return; }
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveServidor() });
  const j = sub.toJSON();
  await q(sb.from("push_suscripciones").upsert(
    { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, dispositivo: nombreDispositivo() },
    { onConflict: "endpoint" }));
  toast("🔔 Notificaciones activadas");
}

async function desactivarNotificaciones() {
  const sub = await suscripcionActual();
  if (sub) {
    await q(sb.from("push_suscripciones").delete().eq("endpoint", sub.endpoint));
    await sub.unsubscribe();
  }
  toast("🔕 Desactivadas en este dispositivo");
}

async function notificacionPrueba() {
  // Se crea una tarea con aviso en 1 minuto: la manda el servidor, igual que un aviso real
  await q(sb.from("tareas").insert({
    titulo: "Prueba de aviso 🔔", recordar_en: new Date(Date.now() + 60000).toISOString(), estimado_min: 1, categoria: "prueba",
  }));
  toast("⏳ En 1 minuto te llega (podés cerrar la app)");
}

// ---------------------------------------------------------------------
// Modal genérico
// ---------------------------------------------------------------------
function abrirModal(html, alGuardar) {
  const dlg = $("#modal"), form = $("#modal-cuerpo");
  form.innerHTML = html;
  form.onsubmit = async (e) => {
    e.preventDefault();
    try { if (await alGuardar(form, "guardar")) { dlg.close(); render(); } } catch { /* toast ya mostrado */ }
  };
  $$("[data-m]", form).forEach((b) => b.addEventListener("click", async () => {
    if (b.dataset.m === "cancelar") return dlg.close();
    try { if (await alGuardar(form, b.dataset.m)) { dlg.close(); render(); } } catch { /* */ }
  }));
  dlg.showModal();
}

// ---------------------------------------------------------------------
// Eventos de la vista
// ---------------------------------------------------------------------
function enlazar() {
  const c = $("#contenido");

  $$("form[data-accion]", c).forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    try {
      switch (f.dataset.accion) {
        case "rapida": {
          const texto = fd.get("texto").trim(); if (!texto) return;
          await crearRapida(texto); break;
        }
        case "compra-nueva": {
          const texto = fd.get("item").trim(); if (!texto) return;
          const filas = texto.split(/,\s*/).filter(Boolean).map((x) => {
            const m = x.match(/^(.*?)(?:\s*[x×]\s*(\d+)|\s+(\d+))?$/i);
            return { item: (m?.[1] || x).trim(), cantidad: m?.[2] || m?.[3] || null };
          });
          await q(sb.from("compras").insert(filas)); break;
        }
        case "proyecto-nuevo": {
          const nombre = fd.get("nombre").trim(); if (!nombre) return;
          await q(sb.from("proyectos").insert({ nombre, color: fd.get("color") }));
          await cargarProyectos(); break;
        }
        case "guardar-perfil": {
          const d = Object.fromEntries(fd);
          await q(sb.from("perfil").update({
            hora_resumen: d.hora_resumen || "07:00", hora_revision: d.hora_revision || "22:00",
            silencio_desde: d.silencio_desde || null, silencio_hasta: d.silencio_hasta || null,
            gmail_etiqueta: d.gmail_etiqueta.trim() || "Asistente",
          }).eq("user_id", estado.usuario.id));
          toast("💾 Guardado"); break;
        }
        case "guardar-turnos": {
          const nombres = fd.getAll("c_nombre"), inis = fd.getAll("c_inicio"), fines = fd.getAll("c_fin");
          const ciclo = nombres.map((n, i) => (inis[i] && fines[i] ? { nombre: n || "Turno", inicio: inis[i], fin: fines[i] } : { nombre: n || "Franco" }));
          await q(sb.from("turnos_patron").upsert({ user_id: estado.usuario.id, fecha_inicio: fd.get("fecha_inicio"), ciclo, actualizado: new Date().toISOString() }));
          const n = await q(sb.rpc("generar_turnos", { p_user: estado.usuario.id, p_dias: 45 }));
          toast(`👷 ${n} turnos cargados en la agenda`); break;
        }
      }
      render();
    } catch { /* toast ya mostrado */ }
  }));

  const entrada = $("form.rapida[data-accion=rapida] input", c);
  if (entrada) entrada.addEventListener("input", () => { $("#vista-previa").innerHTML = vistaPrevia(entrada.value); });

  c.onclick = async (e) => {
    const el = e.target.closest("[data-accion]");
    if (!el || el.tagName === "FORM") return;
    const { accion, id } = el.dataset;
    try {
      switch (accion) {
        case "toggle": {
          const marcado = el.classList.contains("marcado");
          if (marcado) await q(sb.from("tareas").update({ estado: "pendiente" }).eq("id", id));
          else { await q(sb.rpc("terminar_tarea", { p_tarea: id, p_user: estado.usuario.id })); toast("✅ ¡Bien!"); }
          break;
        }
        case "empezar": await q(sb.rpc("empezar_tarea", { p_tarea: id, p_user: estado.usuario.id })); toast("▶️ Cronómetro andando"); if (estado.seccion !== "ahora") return ir("ahora"); break;
        case "terminar": await q(sb.rpc("terminar_tarea", { p_tarea: id, p_user: estado.usuario.id })); toast("✅ ¡Terminada!"); break;
        case "pausar": await q(sb.rpc("pausar_tarea", { p_user: estado.usuario.id })); toast("⏸️ Pausada"); break;
        case "editar": return editarTarea(id);
        case "filtro": estado.filtroTareas = id; break;
        case "filtrar-proyecto": estado.filtroTareas = id; return ir("tareas");
        case "archivar":
          if (!confirm("¿Archivar el proyecto? Sus tareas quedan.")) return;
          await q(sb.from("proyectos").update({ archivado: true }).eq("id", id)); await cargarProyectos(); break;
        case "comprar": await q(sb.from("compras").update({ comprado: el.dataset.v === "true" }).eq("id", id)); break;
        case "limpiar-compras": await q(sb.from("compras").delete().eq("comprado", true)); break;
        case "habito":
          if (el.dataset.v === "true") await q(sb.from("habito_registros").insert({ habito_id: id, fecha: hoyLocal() }));
          else await q(sb.from("habito_registros").delete().eq("habito_id", id).eq("fecha", hoyLocal()));
          break;
        case "editar-habito": return editarHabito(id);
        case "nuevo-evento": return nuevoEvento();
        case "borrar-evento":
          if (!confirm("¿Borrar este evento?")) return;
          await q(sb.from("eventos").delete().eq("id", id)); break;
        case "ciclo-mas": {
          const cont = $("#ciclo");
          cont.insertAdjacentHTML("beforeend", filaCiclo({ nombre: "" }, cont.children.length));
          return;
        }
        case "ciclo-menos": { const cont = $("#ciclo"); if (cont.children.length > 1) cont.lastElementChild.remove(); return; }
        case "ir-mas": return ir("mas");
        case "notif-activar": await activarNotificaciones(); break;
        case "notif-desactivar": await desactivarNotificaciones(); break;
        case "notif-prueba": await notificacionPrueba(); return;
        case "salir": await sb.auth.signOut(); location.reload(); return;
        default: return;
      }
      render();
    } catch { /* toast ya mostrado */ }
  };
}

// Service worker (funciona como app instalada y abre más rápido)
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

iniciar();
