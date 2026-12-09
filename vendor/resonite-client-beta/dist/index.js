"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Resonite = void 0;
const axios_1 = __importDefault(require("axios"));
const uuid_1 = require("uuid");
const signalr_1 = require("@microsoft/signalr");
const postUserSession = async ({ username, password }) => {
    var _a, _b;
    try {
        return {
            status: "success",
            data: (_b = (_a = (await axios_1.default.post("https://api.resonite.com/userSessions", {
                username,
                authentication: { $type: "password", password },
                secretMachineId: (0, uuid_1.v4)(),
                rememberMe: true,
            }, {
                timeout: 15000,
                headers: {
                    UID: Array.from({ length: 64 }, () => Math.floor(Math.random() * 10).toString()).join(""),
                },
            }))) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.entity,
        };
    }
    catch (_c) {
        return { status: "error" };
    }
};
const getAuthHeader = (userSession) => {
    return {
        Authorization: `res ${userSession.userId}:${userSession.token}`,
    };
};
const apiNegotiateHub = async ({ userSession }) => {
    return (await axios_1.default.post(`https://api.resonite.com/hub/negotiate`, {}, { headers: getAuthHeader(userSession), timeout: 15000 })).data;
};
class Resonite {
    async login(credentials) {
        this.credentials = Object.assign({}, credentials);
        await this.reconnect();
    }
    reconnect() {
        if (!this.connecting) {
            this.connecting = this.connect().finally(() => { this.connecting = undefined; });
        }
        return this.connecting;
    }
    async connect() {
        var _a, _b, _c;
        if (!this.credentials)
            throw new Error('Resonite login is required');
        const previous = this.hubConnection;
        this.hubConnection = undefined;
        this.userSession = undefined;
        await (previous === null || previous === void 0 ? void 0 : previous.stop());
        const response = await postUserSession(this.credentials);
        if (response.status === 'error' || !((_a = response.data) === null || _a === void 0 ? void 0 : _a.userId) || !((_b = response.data) === null || _b === void 0 ? void 0 : _b.token)) {
            throw new Error('Resonite authentication is unavailable');
        }
        this.userSession = response.data;
        try {
            await apiNegotiateHub({ userSession: this.userSession });
            const connection = new signalr_1.HubConnectionBuilder()
                .withUrl("https://api.resonite.com/hub", {
                headers: Object.assign(Object.assign({}, getAuthHeader(this.userSession)), { UID: "3938864707906751945764780632753630221639192417011504763765762929", SecretClientAccessKey: "" }),
                skipNegotiation: true,
                transport: signalr_1.HttpTransportType.WebSockets,
            })
                .withAutomaticReconnect()
                .configureLogging(signalr_1.LogLevel.Error)
                .build();
            this.hubConnection = connection;
            await connection.start();
        }
        catch (_d) {
            await ((_c = this.hubConnection) === null || _c === void 0 ? void 0 : _c.stop().catch(() => { }));
            this.hubConnection = undefined;
            this.userSession = undefined;
            throw new Error('Resonite connection is unavailable');
        }
    }
    async connection() {
        var _a, _b;
        if (((_a = this.hubConnection) === null || _a === void 0 ? void 0 : _a.state) !== signalr_1.HubConnectionState.Connected)
            await this.reconnect();
        if (((_b = this.hubConnection) === null || _b === void 0 ? void 0 : _b.state) !== signalr_1.HubConnectionState.Connected) {
            throw new Error('Resonite connection is unavailable');
        }
        return this.hubConnection;
    }
    async sendTextMessage({ targetUserId, message }) {
        var _a, _b;
        const connection = await this.connection();
        const MessageID = "MSG-" + (0, uuid_1.v4)();
        await connection.send("SendMessage", {
            id: MessageID,
            ownerId: (_a = this.userSession) === null || _a === void 0 ? void 0 : _a.userId,
            recipientId: targetUserId,
            senderId: (_b = this.userSession) === null || _b === void 0 ? void 0 : _b.userId,
            messageType: "Text",
            content: message,
            sendTime: new Date().toISOString(),
        });
    }
    async addContact({ targetUserId }) {
        var _a;
        const connection = await this.connection();
        await connection.invoke("UpdateContact", {
            id: targetUserId,
            ownerId: (_a = this.userSession) === null || _a === void 0 ? void 0 : _a.userId,
            contactStatus: "Accepted",
            isAccepted: true,
        });
    }
}
exports.Resonite = Resonite;
