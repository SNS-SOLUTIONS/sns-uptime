const dayjs = require("dayjs");
const { DOWN, UP, PENDING, MAINTENANCE, appName } = require("../../src/util");

// Same plugins as the server, so that this module also works on its own (tests)
dayjs.extend(require("dayjs/plugin/utc"));
dayjs.extend(require("../modules/dayjs/plugin/timezone"));

/**
 * How each kind of mail introduces itself: the subject starts with the emoji
 * and the label, the header of the mail takes the color.
 */
const KINDS = {
    down: {
        emoji: "🔴",
        label: "Hors ligne",
        color: "#dc3545",
        detail: "Erreur",
    },
    reminder: {
        emoji: "🔴",
        label: "Toujours hors ligne",
        color: "#dc3545",
        detail: "Erreur",
    },
    up: {
        emoji: "✅",
        label: "Rétabli",
        color: "#198754",
        detail: "Réponse",
    },
    pending: {
        emoji: "🟠",
        label: "En attente",
        color: "#b45309",
        detail: "Détail",
    },
    maintenance: {
        emoji: "🔵",
        label: "En maintenance",
        color: "#1747f5",
        detail: "Détail",
    },
    test: {
        emoji: "🧪",
        label: "Mail de test",
        color: "#475569",
        detail: "Erreur",
    },
};

/** Longest detail kept: an error message can carry a whole page */
const MAX_DETAIL_LENGTH = 1500;

/**
 * Escape a text for HTML
 * @param {*} text Text to escape
 * @returns {string} Escaped text
 */
function escapeHTML(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * Date and time in French, in the timezone of the server
 * @param {string} utcTime Date and time, UTC
 * @param {?string} timezone Timezone of the server
 * @returns {string} "02/12/2026 à 15:04:05"
 */
function formatDateTime(utcTime, timezone) {
    const time = dayjs.utc(utcTime);

    return (timezone ? time.tz(timezone) : time.local()).format("DD/MM/YYYY [à] HH:mm:ss");
}

/**
 * Duration in French, to the minute
 * @param {number} milliseconds Duration
 * @returns {string} "moins d'une minute", "25 min", "1 h 5 min", "2 j 3 h"
 */
function formatDuration(milliseconds) {
    const totalMinutes = Math.floor(milliseconds / 60000);

    if (totalMinutes < 1) {
        return "moins d'une minute";
    }

    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) {
        return hours > 0 ? `${days} j ${hours} h` : `${days} j`;
    }
    if (hours > 0) {
        return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
    }

    return `${minutes} min`;
}

/**
 * Tag as the interface writes it
 * @param {object} tag Tag of the monitor
 * @returns {string} "FTTH", or "Lien: 4G" when it has a value
 */
function tagText(tag) {
    return tag.value ? `${tag.name}: ${tag.value}` : tag.name;
}

/**
 * Kind of mail for a heartbeat
 * @param {object} heartbeatJSON Heartbeat details
 * @returns {string} Key of KINDS
 */
function getKind(heartbeatJSON) {
    switch (heartbeatJSON.status) {
        case DOWN:
            // A reminder is sent while the monitor stays down, on a beat that changes nothing
            return heartbeatJSON.important ? "down" : "reminder";
        case UP:
            return "up";
        case PENDING:
            return "pending";
        case MAINTENANCE:
            return "maintenance";
        default:
            return "down";
    }
}

/**
 * Message of the probe, cleaned for the mail: no blank line, not endless.
 * "N/A" is what the notifications put in place of an empty message.
 * @param {?string} msg Message of the heartbeat
 * @returns {string[]} Its lines, none when there is nothing to show
 */
function getDetailLines(msg) {
    let text = String(msg ?? "").trim();

    if (text === "" || text === "N/A") {
        return [];
    }
    if (text.length > MAX_DETAIL_LENGTH) {
        text = text.slice(0, MAX_DETAIL_LENGTH) + "…";
    }

    return text.split(/\r?\n/).map(line => line.trimEnd()).filter(line => line.trim() !== "");
}

/**
 * Rows of the mail: where the monitor is filed, its tags, its address, then
 * the times of the outage
 * @param {object} monitorJSON Monitor details, from Monitor.toNotificationJSON()
 * @param {object} heartbeatJSON Heartbeat details, from Monitor.toNotificationHeartbeatJSON()
 * @param {string} kind Key of KINDS
 * @param {string} address Address checked by the monitor
 * @returns {{label: string, value: string, tags?: object[]}[]} Rows, in order
 */
function getRows(monitorJSON, heartbeatJSON, kind, address) {
    const rows = [];
    const placement = monitorJSON.placement ?? { monitor: monitorJSON.name };
    const timezone = heartbeatJSON.timezone;

    for (const [ label, value ] of [
        [ "Agence", placement.agency ],
        [ "Client", placement.client ],
        [ "Site", placement.site ],
        [ "Sonde", placement.monitor ],
    ]) {
        if (value) {
            rows.push({
                label,
                value,
            });
        }
    }

    const tags = monitorJSON.tags ?? [];
    if (tags.length > 0) {
        rows.push({
            label: tags.length > 1 ? "Étiquettes" : "Étiquette",
            value: tags.map(tagText).join(", "),
            tags,
        });
    }

    if (address && monitorJSON.type !== "push") {
        rows.push({
            label: "Adresse",
            value: address,
        });
    }

    const downSince = heartbeatJSON.downSince;
    const time = heartbeatJSON.time;

    if (kind === "up") {
        if (downSince) {
            rows.push({
                label: "Début de la panne",
                value: formatDateTime(downSince, timezone),
            });
        }
        rows.push({
            label: "Rétabli le",
            value: formatDateTime(time, timezone),
        });
        if (downSince) {
            rows.push({
                label: "Durée de la panne",
                value: formatDuration(dayjs.utc(time).diff(dayjs.utc(downSince))),
            });
        }

        const acknowledgement = heartbeatJSON.acknowledgement;
        if (acknowledgement?.displayName) {
            rows.push({
                label: "Pris en charge par",
                value: acknowledgement.createdDate
                    ? `${acknowledgement.displayName}, le ${formatDateTime(acknowledgement.createdDate, timezone)}`
                    : acknowledgement.displayName,
            });
        }

        if (typeof heartbeatJSON.ping === "number") {
            rows.push({
                label: "Temps de réponse",
                value: `${heartbeatJSON.ping} ms`,
            });
        }
    } else if (kind === "down" || kind === "reminder" || kind === "test") {
        rows.push({
            label: "Hors ligne depuis",
            value: formatDateTime(downSince || time, timezone),
        });
        if (kind === "reminder" && downSince) {
            rows.push({
                label: "Durée",
                value: formatDuration(dayjs.utc(time).diff(dayjs.utc(downSince))),
            });
        }
    } else {
        rows.push({
            label: "Heure",
            value: formatDateTime(time, timezone),
        });
    }

    return rows;
}

/**
 * Line shown by the inbox next to the subject
 * @param {string} kind Key of KINDS
 * @param {object[]} rows Rows of the mail
 * @param {string} address Address checked by the monitor
 * @returns {string} Preview text
 */
function getPreview(kind, rows, address) {
    const value = label => rows.find(row => row.label === label)?.value;

    switch (kind) {
        case "down":
            return `Hors ligne depuis le ${value("Hors ligne depuis")}` + (address ? ` · ${address}` : "");
        case "reminder":
            return value("Durée") ? `Toujours hors ligne, depuis ${value("Durée")}` : "Toujours hors ligne";
        case "up":
            return value("Durée de la panne") ? `Rétabli après ${value("Durée de la panne")} de panne` : "Rétabli";
        case "test":
            return "La notification fonctionne : voici un exemple d'alerte";
        default:
            return KINDS[kind].label;
    }
}

/**
 * The mail, in plain text and in HTML
 * @param {object} data What to show
 * @param {string} data.kind Key of KINDS
 * @param {string} data.subject Subject
 * @param {string} data.preview Line shown by the inbox next to the subject
 * @param {string} data.name Name of the monitor
 * @param {string} data.location Groups holding the monitor, "AGENCE - CLIENT"
 * @param {?string} data.intro Sentence above the rows
 * @param {object[]} data.rows Rows
 * @param {string[]} data.detailLines Message of the probe
 * @param {?string} data.link Link to the monitor in SNS Uptime
 * @param {string} data.linkLabel Text of the link
 * @param {?string} data.notificationName Name of the notification sending it
 * @param {?string} data.timezone Timezone of the times
 * @returns {{subject: string, text: string, html: string}} Mail
 */
function render(data) {
    const kind = KINDS[data.kind];
    const footer = [
        `Envoyé par ${appName}`,
        data.notificationName ? `notification « ${data.notificationName} »` : null,
        data.timezone ? `heures en ${data.timezone}` : null,
    ].filter(Boolean).join(" · ");

    // Plain text, for the mail clients that do not show HTML
    const lines = [ `${kind.emoji} ${kind.label} : ${data.name}` ];
    if (data.location) {
        lines.push(data.location);
    }
    lines.push("");
    if (data.intro) {
        lines.push(data.intro, "");
    }
    lines.push(...data.rows.map(row => `${row.label} : ${row.value}`));
    if (data.detailLines.length > 0) {
        lines.push("", `${kind.detail} :`, ...data.detailLines);
    }
    if (data.link) {
        lines.push("", `${data.linkLabel} : ${data.link}`);
    }
    lines.push("", "-- ", footer);
    const text = lines.join("\n");

    const rowsHTML = data.rows.map(row => {
        const value = row.tags
            ? row.tags.map(tag => {
                const color = /^#[0-9a-f]{3,8}$/i.test(tag.color ?? "") ? tag.color : "#6b7280";
                return `<span style="display:inline-block;margin:0 4px 2px 0;padding:2px 10px;border-radius:10px;background-color:${color};color:#ffffff;font-size:12px;font-weight:600;line-height:18px;">${escapeHTML(tagText(tag))}</span>`;
            }).join("")
            : escapeHTML(row.value);

        return `<tr>
<td style="padding:7px 12px 7px 0;border-bottom:1px solid #eef0f3;color:#6b7280;font-size:14px;line-height:22px;white-space:nowrap;vertical-align:top;width:1%;">${escapeHTML(row.label)}</td>
<td style="padding:7px 0;border-bottom:1px solid #eef0f3;color:#111827;font-size:14px;font-weight:600;line-height:22px;vertical-align:top;">${value}</td>
</tr>`;
    }).join("\n");

    const detailHTML = data.detailLines.length === 0 ? "" : `
<div style="margin:20px 0 6px;color:#6b7280;font-size:13px;">${escapeHTML(kind.detail)}</div>
<div style="padding:10px 12px;background-color:#f6f8fa;border:1px solid #e5e7eb;border-radius:6px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:12px;line-height:18px;color:#1f2937;word-break:break-word;">${data.detailLines.map(escapeHTML).join("<br>")}</div>`;

    const buttonHTML = !data.link ? "" : `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;">
<tr><td bgcolor="#1f2937" style="background-color:#1f2937;border-radius:6px;">
<a href="${escapeHTML(data.link)}" style="display:inline-block;padding:10px 18px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">${escapeHTML(data.linkLabel)}</a>
</td></tr>
</table>`;

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHTML(data.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHTML(data.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f4f6;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<tr><td bgcolor="${kind.color}" style="background-color:${kind.color};padding:20px 24px;color:#ffffff;">
<div style="font-size:12px;font-weight:700;letter-spacing:1px;">${escapeHTML(kind.label.toUpperCase())}</div>
<div style="margin-top:6px;font-size:22px;font-weight:700;line-height:28px;">${escapeHTML(data.name)}</div>${data.location ? `
<div style="margin-top:2px;font-size:14px;line-height:20px;">${escapeHTML(data.location)}</div>` : ""}
</td></tr>
<tr><td style="padding:20px 24px 24px;">${data.intro ? `
<p style="margin:0 0 16px;color:#111827;font-size:14px;line-height:20px;">${escapeHTML(data.intro)}</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rowsHTML}
</table>${detailHTML}${buttonHTML}
</td></tr>
<tr><td style="padding:12px 24px;background-color:#f9fafb;color:#9ca3af;font-size:12px;line-height:18px;">${escapeHTML(footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

    return {
        subject: data.subject,
        text,
        html,
    };
}

/**
 * The SNS Uptime mail about a monitor that went down, is still down or came
 * back: status and full name in the subject, then the agency, the client, the
 * site, the tags, the address, the times of the outage, the message of the
 * probe and a link to the monitor.
 * @param {object} options What the mail is about
 * @param {object} options.monitorJSON Monitor details, from Monitor.toNotificationJSON()
 * @param {object} options.heartbeatJSON Heartbeat details, from Monitor.toNotificationHeartbeatJSON()
 * @param {string} options.address Address checked by the monitor
 * @param {?string} options.link Link to the monitor in SNS Uptime
 * @param {?string} options.notificationName Name of the notification sending it
 * @param {boolean} options.toAcknowledger Is it sent to the person who had taken the incident?
 * @returns {{subject: string, text: string, html: string}} Mail
 */
function buildMonitorMail({ monitorJSON, heartbeatJSON, address, link = null, notificationName = null, toAcknowledger = false }) {
    const kind = getKind(heartbeatJSON);
    const rows = getRows(monitorJSON, heartbeatJSON, kind, address);
    const fullName = monitorJSON.fullName || monitorJSON.name;

    return render({
        kind,
        subject: `${KINDS[kind].emoji} ${KINDS[kind].label} : ${fullName}`,
        preview: getPreview(kind, rows, address),
        name: monitorJSON.name,
        location: (monitorJSON.path ?? []).slice(0, -1).join(" - "),
        intro: toAcknowledger && kind === "up" ? "Vous aviez pris en charge cet incident : la sonde est de nouveau en ligne." : null,
        rows,
        detailLines: getDetailLines(heartbeatJSON.msg),
        link,
        linkLabel: `Voir la sonde dans ${appName}`,
        notificationName,
        timezone: heartbeatJSON.timezone,
    });
}

/**
 * The mail sent by the Test button: an example of alert, on a monitor that
 * does not exist, so that the look can be checked without breaking anything
 * @param {object} options What the mail is about
 * @param {?string} options.link Link to SNS Uptime
 * @param {?string} options.notificationName Name of the notification being tested
 * @param {?string} options.timezone Timezone of the server
 * @returns {{subject: string, text: string, html: string}} Mail
 */
function buildTestMail({ link = null, notificationName = null, timezone = null }) {
    const now = dayjs.utc().format("YYYY-MM-DD HH:mm:ss");
    const monitorJSON = {
        name: "Siège",
        type: "ping",
        path: [ "MARSEILLE", "CLIENT 1", "Siège" ],
        placement: {
            agency: "MARSEILLE",
            client: "CLIENT 1",
            site: "Siège",
            monitor: "",
        },
        tags: [
            {
                name: "FTTH",
                value: "",
                color: "#2563EB",
            },
        ],
    };
    const heartbeatJSON = {
        status: DOWN,
        important: true,
        time: now,
        downSince: now,
        timezone,
        msg: "Request timed out",
    };
    const rows = getRows(monitorJSON, heartbeatJSON, "test", "192.0.2.10");

    return render({
        kind: "test",
        subject: `${KINDS.test.emoji} Test de notification${notificationName ? ` : ${notificationName}` : ""}`,
        preview: getPreview("test", rows, null),
        name: "Exemple d'alerte",
        location: "Aucune sonde n'est réellement tombée",
        intro: "Si vous lisez ce mail, la notification fonctionne. Voici à quoi ressemblera une alerte, sur une sonde fictive :",
        rows,
        detailLines: getDetailLines(heartbeatJSON.msg),
        link,
        linkLabel: `Ouvrir ${appName}`,
        notificationName,
        timezone,
    });
}

module.exports = {
    buildMonitorMail,
    buildTestMail,
    formatDuration,
};
