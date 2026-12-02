const test = require("node:test");
const assert = require("node:assert");
const { getMonitorFullName, DOWN } = require("../../src/util");
const NotificationProvider = require("../../server/notification-providers/notification-provider");
const SMTP = require("../../server/notification-providers/smtp");

const ftth = {
    name: "FTTH",
    value: "",
};

const fullName = "MARSEILLE - CLIENT 1 - Siège (FTTH)";

test("Full name - agency, client, then the monitor", () => {
    assert.strictEqual(getMonitorFullName([ "MARSEILLE", "CLIENT 1", "Siège" ]), "MARSEILLE - CLIENT 1 - Siège");
});

test("Full name - every folder between the agency and the monitor", () => {
    assert.strictEqual(getMonitorFullName([ "MARSEILLE", "CLIENT 1", "Site A", "Pare-feu" ]), "MARSEILLE - CLIENT 1 - Site A - Pare-feu");
});

test("Full name - missing levels are left out", () => {
    assert.strictEqual(getMonitorFullName([ "MARSEILLE", "Routeur" ]), "MARSEILLE - Routeur");
    assert.strictEqual(getMonitorFullName([ "SRV-01" ]), "SRV-01");
    assert.strictEqual(getMonitorFullName([ "SRV-01" ], []), "SRV-01");
});

test("Full name - tags in brackets, written like in the interface", () => {
    assert.strictEqual(getMonitorFullName([ "MARSEILLE", "CLIENT 1", "Siège" ], [ ftth ]), fullName);

    const tags = [
        {
            name: "Lien",
            value: "4G",
        },
        {
            name: "Prioritaire",
            value: null,
        },
        {
            name: "Secours",
        },
    ];
    assert.strictEqual(getMonitorFullName([ "MARSEILLE", "CLIENT 1", "Siège" ], tags), "MARSEILLE - CLIENT 1 - Siège (Lien: 4G, Prioritaire, Secours)");
});

test("Notification providers show the full name, the bare name otherwise", () => {
    const provider = new NotificationProvider();
    const monitorJSON = {
        name: "Siège",
        fullName,
    };

    assert.strictEqual(provider.monitorFullName(monitorJSON), fullName);
    assert.strictEqual(provider.monitorFullName({ name: "Siège" }), "Siège");
    assert.strictEqual(provider.monitorFullName(null), undefined);
});

test("Mail templates get the full name next to the bare name", () => {
    const monitorJSON = {
        type: "http",
        url: "https://example.com",
        name: "Siège",
        fullName,
        placement: {
            agency: "MARSEILLE",
            client: "CLIENT 1",
            site: "Siège",
            monitor: "",
        },
        tags: [
            ftth,
            {
                name: "Lien",
                value: "4G",
            },
        ],
    };
    const context = new SMTP().generateContext("msg", monitorJSON, { status: DOWN });

    assert.strictEqual(context.name, "Siège");
    assert.strictEqual(context.fullName, fullName);
    assert.strictEqual(context.agency, "MARSEILLE");
    assert.strictEqual(context.client, "CLIENT 1");
    assert.strictEqual(context.site, "Siège");
    assert.strictEqual(context.tags, "FTTH, Lien: 4G");

    // Test notification: no monitor at all, each part says which one it is
    const testContext = new SMTP().generateContext("Testing", null, null);
    assert.strictEqual(testContext.fullName, "AGENCE - CLIENT - SITE (ÉTIQUETTE)");
    assert.strictEqual(testContext.agency, "AGENCE");
});
