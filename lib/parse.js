// ARCHIVO GENERADO desde supabase/functions/_shared (no editar a mano). Regenerar: npm run web:lib
// Entiende tareas escritas en castellano rioplatense, por ejemplo:
//   "mañana 18hs llamar al contador 20m #mirages !"
//   "comprar cables el viernes a las 10"
//   "pasado 9:30 revisar OLT 1h30 recordar 30m antes"
// Devuelve el título limpio y los datos que encontró.
import { localAUtc, partesLocales, sumarDias, TZ_DEFECTO } from "./tiempo.js";
const DIAS_SEMANA = {
    domingo: 0, lunes: 1, martes: 2, miercoles: 3, miércoles: 3,
    jueves: 4, viernes: 5, sabado: 6, sábado: 6,
};
export function parsearTarea(texto, ahora = new Date(), tz = TZ_DEFECTO) {
    let t = " " + texto.trim() + " ";
    const hoy = partesLocales(ahora, tz);
    let fecha = null;
    let hora = null;
    let estimado = null;
    let proyecto = null;
    let prioridad = 2;
    let antesMin = null;
    const quitar = (re) => { t = t.replace(re, " "); };
    // Prioridad: "!" o "urgente" = alta; "?" al final = baja
    if (/(^|\s)(!+|urgente)(?=\s)/i.test(t)) {
        prioridad = 1;
        quitar(/(^|\s)(!+|urgente)(?=\s)/gi);
    }
    // Proyecto: #nombre
    const mp = t.match(/\s#([\p{L}\p{N}_-]+)/u);
    if (mp) {
        proyecto = mp[1];
        quitar(/\s#[\p{L}\p{N}_-]+/u);
    }
    // Recordar X antes: "recordar 30m antes", "avisame 1h antes"
    const ma = t.match(/\s(?:recordar|recordame|avisar|avisame|avísame)\s+(\d+)\s*(m|min|minutos?|h|hs|horas?)\s+antes(?=\s)/i);
    if (ma) {
        antesMin = Number(ma[1]) * (/^h/i.test(ma[2]) ? 60 : 1);
        quitar(/\s(?:recordar|recordame|avisar|avisame|avísame)\s+\d+\s*(m|min|minutos?|h|hs|horas?)\s+antes(?=\s)/i);
    }
    // Fecha
    if (/\spasado\s+mañana(?=\s)|\spasado(?=\s)/i.test(t)) {
        fecha = sumarDias(hoy.fecha, 2);
        quitar(/\spasado(\s+mañana)?(?=\s)/i);
    }
    else if (/\smañana(?=\s)/i.test(t)) {
        fecha = sumarDias(hoy.fecha, 1);
        quitar(/\smañana(?=\s)/i);
    }
    else if (/\shoy(?=\s)/i.test(t)) {
        fecha = hoy.fecha;
        quitar(/\shoy(?=\s)/i);
    }
    else {
        const md = t.match(/\s(?:el\s+)?(domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)(?=\s)/i);
        if (md) {
            const objetivo = DIAS_SEMANA[md[1].toLowerCase()];
            let dif = (objetivo - hoy.dow + 7) % 7;
            if (dif === 0)
                dif = 7;
            fecha = sumarDias(hoy.fecha, dif);
            quitar(/\s(?:el\s+)?(domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)(?=\s)/i);
        }
        else {
            const mf = t.match(/\s(?:el\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\s)/);
            if (mf) {
                let y = mf[3] ? Number(mf[3]) : hoy.y;
                if (y < 100)
                    y += 2000;
                const cand = `${y}-${mf[2].padStart(2, "0")}-${mf[1].padStart(2, "0")}`;
                fecha = !mf[3] && cand < hoy.fecha ? `${y + 1}${cand.slice(4)}` : cand;
                quitar(/\s(?:el\s+)?\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?=\s)/);
            }
        }
    }
    // Duración estimada: "20m", "45 min", "1h", "1h30", "2 horas" (antes que la hora para no confundir "1h")
    const mdur = t.match(/\s(\d+)\s*h(?:s|oras?)?\s*(\d{1,2})?\s*(?:m|min)?(?=\s)(?!\s*(?:antes))/i);
    const mdurMin = t.match(/\s(\d+)\s*(?:m|min|minutos?)(?=\s)/i);
    // "18hs" sin minutos suele ser una hora del día, no una duración: si es >= 6 lo tomamos como hora
    if (mdur && !(Number(mdur[1]) >= 6 && !mdur[2] && /hs/i.test(mdur[0]))) {
        estimado = Number(mdur[1]) * 60 + (mdur[2] ? Number(mdur[2]) : 0);
        t = t.replace(mdur[0], " ");
    }
    else if (mdurMin) {
        estimado = Number(mdurMin[1]);
        t = t.replace(mdurMin[0], " ");
    }
    // Hora: "18:30", "a las 9", "18hs", "9.30"
    const mh = t.match(/\s(?:a\s+las\s+|a\s+la\s+)?(\d{1,2})(?::|\.)(\d{2})(?:\s*hs)?(?=\s)/i)
        || t.match(/\s(?:a\s+las\s+|a\s+la\s+)(\d{1,2})(?:\s*hs)?(?=\s)/i)
        || t.match(/\s(\d{1,2})\s*hs(?=\s)/i);
    if (mh) {
        const hh = Number(mh[1]), mm = mh[2] ? Number(mh[2]) : 0;
        if (hh < 24 && mm < 60) {
            hora = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
            t = t.replace(mh[0], " ");
        }
    }
    // Si hay hora pero no fecha: hoy, o mañana si esa hora ya pasó
    if (hora && !fecha)
        fecha = hora <= hoy.hora ? sumarDias(hoy.fecha, 1) : hoy.fecha;
    let vence = null;
    if (fecha)
        vence = localAUtc(fecha, hora ?? "23:59", tz);
    let recordar = null;
    if (vence && hora) {
        recordar = new Date(vence.getTime() - (antesMin ?? 0) * 60000);
    }
    else if (fecha && !hora) {
        recordar = localAUtc(fecha, "09:00", tz); // tareas con día pero sin hora: aviso a las 9
        if (recordar <= ahora)
            recordar = null;
    }
    const titulo = t.replace(/\s+/g, " ").replace(/^\s*(el|a las)\s+/i, "").trim();
    return {
        titulo: titulo ? titulo[0].toUpperCase() + titulo.slice(1) : texto.trim(),
        vence: vence ? vence.toISOString() : null,
        recordar_en: recordar ? recordar.toISOString() : null,
        estimado_min: estimado,
        proyecto,
        prioridad,
    };
}
