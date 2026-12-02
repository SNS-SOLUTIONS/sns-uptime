const test = require("node:test");
const assert = require("node:assert");
const { getMonitorPlacement, DOWN, UP } = require("../../src/util");
const { buildMonitorMail, buildTestMail, formatDuration } = require("../../server/notification-providers/smtp-mail");

const agency = {
    name: "AGENCE",
    type: "group",
    agency: 1,
};
const client = {
    name: "CLIENT",
    type: "group",
    agency: 0,
};
const site = {
    name: "SIEGE MRS",
    type: "group",
    agency: 0,
};

// The case of the mail that was reported: a ping on a site of a client, with a tag
const monitorJSON = {
    id: 12,
    name: "SIEGE MRS",
    type: "ping",
    hostname: "1.9.9.1",
    path: [ "AGENCE", "CLIENT", "SIEGE MRS" ],
    fullName: "AGENCE - CLIENT - SIEGE MRS (FFTO: OPERATEUR)",
    placement: getMonitorPlacement([ agency, client ], "SIEGE MRS"),
    tags: [
        {
            name: "FFTO",
            value: "OPERATEUR",
            color: "#2563EB",
        },
    ],
};

const pingOutput = "PING 1.9.9.1 (1.9.9.1) 56(84) bytes of data.\n\n--- 1.9.9.1 ping statistics ---\n10 packets transmitted, 0 received, 100% packet loss, time 9213ms";

/**
 * Heartbeat details as Monitor.toNotificationHeartbeatJSON() gives them
 * @param {object} fields Fields to set
 * @returns {object} Heartbeat details
 */
function heartbeat(fields) {
    return {
        monitorID: 12,
        status: DOWN,
        important: true,
        time: "2026-12-02 14:04:05.000",
        downSince: "2026-12-02 14:04:05.000",
        timezone: "Europe/Paris",
        msg: pingOutput,
        ping: null,
        acknowledgement: null,
        ...fields,
    };
}

test("Placement - agency, client, site", () => {
    assert.deepStrictEqual(getMonitorPlacement([ agency, client ], "SIEGE MRS"), {
        agency: "AGENCE",
        client: "CLIENT",
        site: "SIEGE MRS",
        monitor: "",
    });
    // The site is a folder: the monitor is named on its own
    const rack = {
        name: "Baie",
        type: "group",
    };
    assert.deepStrictEqual(getMonitorPlacement([ agency, client, site, rack ], "Switch"), {
        agency: "AGENCE",
        client: "CLIENT",
        site: "SIEGE MRS",
        monitor: "Baie / Switch",
    });
    // Right in the agency, or at the root
    assert.deepStrictEqual(getMonitorPlacement([ agency ], "Routeur"), {
        agency: "AGENCE",
        client: "",
        site: "",
        monitor: "Routeur",
    });
    assert.deepStrictEqual(getMonitorPlacement([], "SRV-01"), {
        agency: "",
        client: "",
        site: "",
        monitor: "SRV-01",
    });
    // Outside any agency, the folder at the root is the client
    assert.deepStrictEqual(getMonitorPlacement([ client ], "Siège"), {
        agency: "",
        client: "CLIENT",
        site: "Siège",
        monitor: "",
    });
});

test("Mail - down: status and full name in the subject, each part on its own row", () => {
    const mail = buildMonitorMail({
        monitorJSON,
        heartbeatJSON: heartbeat({}),
        address: "1.9.9.1",
        link: "https://uptime.example/dashboard/12",
        notificationName: "SMTP SNS SOLUTIONS",
    });

    assert.strictEqual(mail.subject, "🔴 Hors ligne : AGENCE - CLIENT - SIEGE MRS (FFTO: OPERATEUR)");
    assert.strictEqual(mail.text, [
        "🔴 Hors ligne : SIEGE MRS",
        "AGENCE - CLIENT",
        "",
        "Agence : AGENCE",
        "Client : CLIENT",
        "Site : SIEGE MRS",
        "Étiquette : FFTO: OPERATEUR",
        "Adresse : 1.9.9.1",
        "Hors ligne depuis : 02/12/2026 à 15:04:05",
        "",
        "Erreur :",
        "PING 1.9.9.1 (1.9.9.1) 56(84) bytes of data.",
        "--- 1.9.9.1 ping statistics ---",
        "10 packets transmitted, 0 received, 100% packet loss, time 9213ms",
        "",
        "Voir la sonde dans SNS Uptime : https://uptime.example/dashboard/12",
        "",
        "-- ",
        "Envoyé par SNS Uptime · notification « SMTP SNS SOLUTIONS » · heures en Europe/Paris",
    ].join("\n"));

    assert.match(mail.html, /HORS LIGNE/);
    assert.match(mail.html, />FFTO: OPERATEUR<\/span>/);
    assert.match(mail.html, /href="https:\/\/uptime\.example\/dashboard\/12"/);
    assert.match(mail.html, /bytes of data\.<br>--- 1\.9\.9\.1 ping statistics ---<br>/);
});

test("Mail - reminder: how long it has been down", () => {
    const mail = buildMonitorMail({
        monitorJSON,
        heartbeatJSON: heartbeat({
            important: false,
            time: "2026-12-02 14:29:40.000",
        }),
        address: "1.9.9.1",
    });

    assert.strictEqual(mail.subject, "🔴 Toujours hors ligne : AGENCE - CLIENT - SIEGE MRS (FFTO: OPERATEUR)");
    assert.match(mail.text, /\nHors ligne depuis : 02\/12\/2026 à 15:04:05\nDurée : 25 min\n/);
    // No link without the primary base URL
    assert.doesNotMatch(mail.text, /Voir la sonde/);
    assert.doesNotMatch(mail.html, /Voir la sonde/);
});

test("Mail - recovery: length of the outage, who took it, response time", () => {
    const heartbeatJSON = heartbeat({
        status: UP,
        important: true,
        time: "2026-12-02 15:09:05.000",
        msg: "N/A",
        ping: 12,
        acknowledgement: {
            displayName: "Jean Dupont",
            createdDate: "2026-12-02 14:10:00",
        },
    });
    const mail = buildMonitorMail({
        monitorJSON,
        heartbeatJSON,
        address: "1.9.9.1",
    });

    assert.strictEqual(mail.subject, "✅ Rétabli : AGENCE - CLIENT - SIEGE MRS (FFTO: OPERATEUR)");
    assert.match(mail.text, /\nDébut de la panne : 02\/12\/2026 à 15:04:05\nRétabli le : 02\/12\/2026 à 16:09:05\nDurée de la panne : 1 h 5 min\nPris en charge par : Jean Dupont, le 02\/12\/2026 à 15:10:00\nTemps de réponse : 12 ms\n/);
    // "N/A" stands for no message: nothing to show
    assert.doesNotMatch(mail.text, /Réponse :|N\/A/);
    assert.doesNotMatch(mail.text, /Vous aviez pris en charge/);

    const personal = buildMonitorMail({
        monitorJSON,
        heartbeatJSON,
        address: "1.9.9.1",
        toAcknowledger: true,
    });
    assert.match(personal.text, /\n\nVous aviez pris en charge cet incident : la sonde est de nouveau en ligne\.\n\nAgence : AGENCE/);
});

test("Mail - the monitor is named on its own when the site is a folder", () => {
    const mail = buildMonitorMail({
        monitorJSON: {
            ...monitorJSON,
            name: "Box",
            path: [ "AGENCE", "CLIENT", "SIEGE MRS", "Box" ],
            fullName: "AGENCE - CLIENT - SIEGE MRS - Box",
            placement: getMonitorPlacement([ agency, client, site ], "Box"),
            tags: [],
        },
        heartbeatJSON: heartbeat({}),
        address: "1.9.9.1",
    });

    assert.match(mail.text, /^🔴 Hors ligne : Box\nAGENCE - CLIENT - SIEGE MRS\n/);
    assert.match(mail.text, /\nSite : SIEGE MRS\nSonde : Box\nAdresse : 1\.9\.9\.1\n/);
    assert.doesNotMatch(mail.text, /Étiquette/);
});

test("Mail - names, tags and messages cannot inject HTML", () => {
    const mail = buildMonitorMail({
        monitorJSON: {
            ...monitorJSON,
            name: "<b>SIEGE</b>",
            path: [ "AGENCE", "CLIENT", "<b>SIEGE</b>" ],
            tags: [
                {
                    name: "x\" onmouseover=\"alert(1)",
                    value: "",
                    color: "red;background:url(https://evil.example)",
                },
            ],
        },
        heartbeatJSON: heartbeat({ msg: "<script>alert(1)</script>" }),
        address: "1.9.9.1",
    });

    assert.doesNotMatch(mail.html, /<b>SIEGE|<script>|evil\.example|onmouseover="/);
    assert.match(mail.html, /&lt;b&gt;SIEGE&lt;\/b&gt;/);
    assert.match(mail.html, /background-color:#6b7280/);
});

test("Mail - test button: an example of alert", () => {
    const mail = buildTestMail({
        link: "https://uptime.example/dashboard",
        notificationName: "SMTP SNS SOLUTIONS",
        timezone: "Europe/Paris",
    });

    assert.strictEqual(mail.subject, "🧪 Test de notification : SMTP SNS SOLUTIONS");
    assert.match(mail.text, /^🧪 Mail de test : Exemple d'alerte\n/);
    assert.match(mail.text, /\nAgence : MARSEILLE\nClient : CLIENT 1\nSite : Siège\nÉtiquette : FTTH\n/);
    // No monitor behind it: the link opens the application
    assert.match(mail.text, /\nOuvrir SNS Uptime : https:\/\/uptime\.example\/dashboard\n/);
    assert.match(mail.html, /MAIL DE TEST/);
});

test("Durations, in French", () => {
    const minute = 60 * 1000;

    assert.strictEqual(formatDuration(30 * 1000), "moins d'une minute");
    assert.strictEqual(formatDuration(25 * minute), "25 min");
    assert.strictEqual(formatDuration(60 * minute), "1 h");
    assert.strictEqual(formatDuration(65 * minute), "1 h 5 min");
    assert.strictEqual(formatDuration(24 * 60 * minute), "1 j");
    assert.strictEqual(formatDuration((51 * 60 + 30) * minute), "2 j 3 h");
});
