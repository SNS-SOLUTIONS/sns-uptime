const test = require("node:test");
const assert = require("node:assert");
const PrometheusClient = require("prom-client");
const { R } = require("redbean-node");
const { Prometheus } = require("../../server/prometheus");

// Tags of the instance, read by initMetrics() without a database: one of them is named like the label of
// the acknowledgement
R.getCol = async () => [ "monitor_acknowledged_by", "Agence Lyon" ];

const monitor = {
    id: 12,
    name: "SIEGE MRS",
    type: "ping",
    url: "",
    hostname: "1.9.9.1",
    port: null,
};

/**
 * Series of monitor_acknowledged, as /metrics shows them
 * @returns {Promise<{labels: object, value: number}[]>} Series
 */
async function acknowledgedSeries() {
    const metric = await PrometheusClient.register.getSingleMetric("monitor_acknowledged").get();
    return metric.values.map(({ labels, value }) => ({
        by: labels.monitor_acknowledged_by,
        client: labels.monitor_client,
        id: labels.monitor_id,
        value,
    }));
}

test("monitor_acknowledged follows the acknowledgement, one series per monitor", async () => {
    await Prometheus.initMetrics();
    const prometheus = new Prometheus(monitor, [], {
        agency: "AGENCE",
        client: "CLIENT",
    });

    prometheus.setAcknowledgement(null);
    assert.deepStrictEqual(await acknowledgedSeries(), [{
        by: "",
        client: "CLIENT",
        id: 12,
        value: 0,
    }]);

    // Someone takes it: same series count, their name, 1
    prometheus.setAcknowledgement("Jean Dupont");
    assert.deepStrictEqual(await acknowledgedSeries(), [{
        by: "Jean Dupont",
        client: "CLIENT",
        id: 12,
        value: 1,
    }]);

    // Released or back up: back to 0, the name goes
    prometheus.setAcknowledgement(null);
    assert.deepStrictEqual(await acknowledgedSeries(), [{
        by: "",
        client: "CLIENT",
        id: 12,
        value: 0,
    }]);

    // Name unknown: acknowledged all the same
    prometheus.setAcknowledgement("");
    assert.deepStrictEqual((await acknowledgedSeries()).map(series => series.value), [ 1 ]);

    prometheus.remove();
});

test("monitor_acknowledged moves with the labels and goes with the monitor", async () => {
    await Prometheus.initMetrics();
    const current = new Prometheus(monitor, [], { client: "CLIENT" });
    current.setAcknowledgement("Jean Dupont");

    // The client folder is renamed: the acknowledgement follows, under the new labels only
    const next = current.moveTo(new Prometheus(monitor, [], { client: "ACME" }));
    assert.deepStrictEqual(await acknowledgedSeries(), [{
        by: "Jean Dupont",
        client: "ACME",
        id: 12,
        value: 1,
    }]);

    // A replaced or stopped instance writes nothing any more
    current.setAcknowledgement(null);
    assert.strictEqual((await acknowledgedSeries()).length, 1);

    next.remove();
    assert.deepStrictEqual(await acknowledgedSeries(), []);
    next.setAcknowledgement("Jean Dupont");
    assert.deepStrictEqual(await acknowledgedSeries(), []);
});

test("A tag cannot take the place of monitor_acknowledged_by", async () => {
    await Prometheus.initMetrics();
    assert.ok(Prometheus.monitorLabelNames.includes("Agence_Lyon"));
    assert.ok(!Prometheus.monitorLabelNames.includes("monitor_acknowledged_by"));

    const prometheus = new Prometheus(monitor, [
        {
            name: "monitor_acknowledged_by",
            value: "Quelqu'un d'autre",
        },
        {
            name: "Agence Lyon",
            value: "oui",
        },
    ], {});
    prometheus.setAcknowledgement("Jean Dupont");

    const metric = await PrometheusClient.register.getSingleMetric("monitor_acknowledged").get();
    assert.deepStrictEqual(metric.values.map(({ labels }) => [ labels.monitor_acknowledged_by, labels.Agence_Lyon ]), [
        [ "Jean Dupont", "oui" ],
    ]);
    prometheus.remove();
});
