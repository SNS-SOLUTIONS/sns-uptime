const nodemailer = require("nodemailer");
const NotificationProvider = require("./notification-provider");
const { DOWN, getMonitorRelativeURL } = require("../../src/util");
const { setting } = require("../util-server");
const { Liquid } = require("liquidjs");
const { buildMonitorMail, buildTestMail } = require("./smtp-mail");

class SMTP extends NotificationProvider {
    name = "smtp";

    /**
     * @inheritdoc
     */
    async send(notification, msg, monitorJSON = null, heartbeatJSON = null) {
        const okMsg = "Sent Successfully.";

        const config = {
            host: notification.smtpHost,
            port: notification.smtpPort,
            secure: notification.smtpSecure,
            tls: {
                rejectUnauthorized: !notification.smtpIgnoreTLSError || false,
            }
        };

        // Fix #1129
        if (notification.smtpDkimDomain) {
            config.dkim = {
                domainName: notification.smtpDkimDomain,
                keySelector: notification.smtpDkimKeySelector,
                privateKey: notification.smtpDkimPrivateKey,
                hashAlgo: notification.smtpDkimHashAlgo,
                headerFieldNames: notification.smtpDkimheaderFieldNames,
                skipFields: notification.smtpDkimskipFields,
            };
        }

        // Should fix the issue in https://github.com/SNS-SOLUTIONS/sns-uptime/issues/26#issuecomment-896373904
        if (notification.smtpUsername || notification.smtpPassword) {
            config.auth = {
                user: notification.smtpUsername,
                pass: notification.smtpPassword,
            };
        }

        // The SNS Uptime mail, HTML with a plain text version, unless templates of
        // the notification take over below
        const isTest = msg.endsWith("Testing");
        const baseURL = await setting("primaryBaseURL");
        let mail;
        if (monitorJSON && heartbeatJSON) {
            mail = buildMonitorMail({
                monitorJSON,
                heartbeatJSON,
                address: this.extractAdress(monitorJSON),
                link: baseURL ? baseURL + getMonitorRelativeURL(monitorJSON.id) : null,
                notificationName: notification.name ?? null,
                toAcknowledger: Boolean(notification.smtpToAcknowledger),
            });
        } else if (isTest) {
            mail = buildTestMail({
                link: baseURL ? baseURL + "/dashboard" : null,
                notificationName: notification.name ?? null,
                timezone: process.env.TZ || null,
            });
        } else {
            // Any other message (certificate expiry...) goes out as it is
            mail = {
                subject: msg,
                text: msg,
            };
        }

        // subject and body are templated
        if ((monitorJSON && heartbeatJSON) || isTest) {
            // cannot end with whitespace as this often raises spam scores
            const customSubject = notification.customSubject?.trim() || "";
            const customBody = notification.customBody?.trim() || "";

            const context = this.generateContext(msg, monitorJSON, heartbeatJSON);
            const engine = new Liquid();
            if (customSubject !== "") {
                const tpl = engine.parse(customSubject);
                mail.subject = await engine.render(tpl, context);
            }
            if (customBody !== "") {
                // A body of one's own replaces the whole mail, in plain text as written
                const tpl = engine.parse(customBody);
                mail.text = await engine.render(tpl, context);
                mail.html = undefined;
            }
        }

        // send mail with defined transport object
        let transporter = nodemailer.createTransport(config);
        await transporter.sendMail({
            from: notification.smtpFrom,
            cc: notification.smtpCC,
            bcc: notification.smtpBCC,
            to: notification.smtpTo,
            subject: mail.subject,
            text: mail.text,
            html: mail.html,
        });

        return okMsg;
    }

    /**
     * Generate context for LiquidJS
     * @param {string} msg  the message that will be included in the context
     * @param {?object} monitorJSON Monitor details (For Up/Down/Cert-Expiry only)
     * @param {?object} heartbeatJSON Heartbeat details (For Up/Down only)
     * @returns {{STATUS: string, status: string, HOSTNAME_OR_URL: string, hostnameOrUrl: string, NAME: string, name: string, fullName: string, agency: string, client: string, site: string, tags: string, monitorJSON: ?object, heartbeatJSON: ?object, msg: string}} the context
     */
    generateContext(msg, monitorJSON, heartbeatJSON) {
        // Let's start with dummy values to simplify code. Those of the parts say
        // which is which when a template is tested.
        let monitorName = "Monitor Name not available";
        let monitorFullName = "AGENCE - CLIENT - SITE (ÉTIQUETTE)";
        let monitorHostnameOrURL = "testing.hostname";
        let placement = {
            agency: "AGENCE",
            client: "CLIENT",
            site: "SITE",
        };
        let tags = "ÉTIQUETTE";

        if (monitorJSON !== null) {
            monitorName = monitorJSON["name"];
            monitorFullName = this.monitorFullName(monitorJSON);
            monitorHostnameOrURL = this.extractAdress(monitorJSON);
            placement = monitorJSON.placement ?? {};
            tags = (monitorJSON.tags ?? []).map(tag => tag.value ? `${tag.name}: ${tag.value}` : tag.name).join(", ");
        }

        let serviceStatus = "⚠️ Test";
        if (heartbeatJSON !== null) {
            serviceStatus = (heartbeatJSON["status"] === DOWN) ? "🔴 Down" : "✅ Up";
        }
        return {
            // for v1 compatibility, to be removed in v3
            "STATUS": serviceStatus,
            "NAME": monitorName,
            "HOSTNAME_OR_URL": monitorHostnameOrURL,

            // variables which are officially supported
            "status": serviceStatus,
            "name": monitorName,
            // Agency, client, folders, name and tags: "MARSEILLE - CLIENT 1 - Siège (FTTH)"
            "fullName": monitorFullName,
            // Each part on its own, "" when there is none (see Monitor.toNotificationJSON())
            "agency": placement.agency ?? "",
            "client": placement.client ?? "",
            "site": placement.site ?? "",
            "tags": tags,
            "hostnameOrURL": monitorHostnameOrURL,
            monitorJSON,
            heartbeatJSON,
            msg,
        };
    }
}

module.exports = SMTP;
