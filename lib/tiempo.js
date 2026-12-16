// ARCHIVO GENERADO desde supabase/functions/_shared (no editar a mano). Regenerar: npm run web:lib
// Utilidades de fecha y hora con zona horaria (sin librerías externas).
export const TZ_DEFECTO = "America/Argentina/Cordoba";
const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export function partesLocales(fecha, tz = TZ_DEFECTO) {
    const f = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    });
    const p = {};
    for (const x of f.formatToParts(fecha))
        p[x.type] = x.value;
    const y = Number(p.year), m = Number(p.month), d = Number(p.day);
    const h = Number(p.hour) % 24, min = Number(p.minute);
    return {
        fecha: `${p.year}-${p.month}-${p.day}`,
        hora: `${String(h).padStart(2, "0")}:${p.minute}`,
        dow: DOW[p.weekday] ?? 0,
        y, m, d, h, min,
    };
}
/** Diferencia (ms) entre la hora local de `tz` y UTC en ese instante. */
function offsetMs(instante, tz) {
    const p = partesLocales(instante, tz);
    const comoUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    const base = Math.floor(instante.getTime() / 60000) * 60000;
    return comoUtc - base;
}
/** Convierte fecha y hora locales (de `tz`) a un instante real. */
export function localAUtc(fecha, hora, tz = TZ_DEFECTO) {
    const [y, m, d] = fecha.split("-").map(Number);
    const [h, mi] = hora.split(":").map(Number);
    const supuesto = Date.UTC(y, m - 1, d, h, mi);
    let r = supuesto - offsetMs(new Date(supuesto), tz);
    r = supuesto - offsetMs(new Date(r), tz); // segunda pasada por cambios de horario
    return new Date(r);
}
export function sumarDias(fecha, dias) {
    const [y, m, d] = fecha.split("-").map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + dias));
    return t.toISOString().slice(0, 10);
}
export function horaAMin(hora) {
    const [h, m] = hora.slice(0, 5).split(":").map(Number);
    return h * 60 + m;
}
/** ¿La hora local `actual` está dentro del rango [desde, hasta) (puede cruzar medianoche)? */
export function enRango(actual, desde, hasta) {
    if (!desde || !hasta)
        return false;
    const a = horaAMin(actual), d = horaAMin(desde), h = horaAMin(hasta);
    return d <= h ? a >= d && a < h : a >= d || a < h;
}
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function textoHora(fecha, tz = TZ_DEFECTO) {
    return partesLocales(new Date(fecha), tz).hora;
}
/** "hoy 18:00", "mañana 09:30", "viernes 19 dic 10:00" */
export function textoCuando(fecha, ahora, tz = TZ_DEFECTO) {
    const p = partesLocales(new Date(fecha), tz);
    const hoy = partesLocales(ahora, tz).fecha;
    if (p.fecha === hoy)
        return `hoy ${p.hora}`;
    if (p.fecha === sumarDias(hoy, 1))
        return `mañana ${p.hora}`;
    if (p.fecha === sumarDias(hoy, -1))
        return `ayer ${p.hora}`;
    return `${DIAS[p.dow]} ${p.d} ${MESES[p.m - 1]} ${p.hora}`;
}
export function textoMinutos(min) {
    min = Math.round(min);
    if (min < 60)
        return `${min} min`;
    const h = Math.floor(min / 60), r = min % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
}
