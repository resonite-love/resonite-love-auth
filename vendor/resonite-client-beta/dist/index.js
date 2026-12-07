"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Resonite = void 0;
const axios_1 = __importDefault(require("axios"));
const uuid_1 = require("uuid");
const signalr_1 = require("@microsoft/signalr");
const postUserSession = ({ username, password }) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    try {
        return {
            status: "success",
            data: (_b = (_a = (yield axios_1.default.post("https://api.resonite.com/userSessions", {
                username,
                authentication: { $type: "password", password },
                secretMachineId: (0, uuid_1.v4)(),
                rememberMe: true,
            }, {
                headers: {
                    UID: Array.from({ length: 64 }, () => Math.floor(Math.random() * 10).toString()).join(""),
                },
            }))) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.entity,
        };
    }
    catch (e) {
        console.error(e);
        return { status: "error" };
    }
});
const getAuthHeader = (userSession) => {
    return {
        Authorization: `res ${userSession.userId}:${userSession.token}`,
    };
};
const apiNegotiateHub = ({ userSession }) => __awaiter(void 0, void 0, void 0, function* () {
    return (yield axios_1.default.post(`https://api.resonite.com/hub/negotiate`, {}, { headers: getAuthHeader(userSession) })).data;
});
class Resonite {
    constructor() {
    }
    login({ username, password }) {
        return new Promise((resolve, reject) => __awaiter(this, void 0, void 0, function* () {
            const response = yield postUserSession({ username, password });
            if (response.status === "error") {
                reject();
            }
            else {
                this.userSession = response.data;
                console.log("apiConnectHub");
                const data = yield apiNegotiateHub({ userSession: this.userSession });
                console.log("res=", JSON.stringify(data));
                this.hubConnection = new signalr_1.HubConnectionBuilder()
                    .withUrl("https://api.resonite.com/hub", {
                    headers: Object.assign(Object.assign({}, getAuthHeader(this.userSession)), { UID: "3938864707906751945764780632753630221639192417011504763765762929", SecretClientAccessKey: "" }),
                    skipNegotiation: true,
                    transport: signalr_1.HttpTransportType.WebSockets,
                })
                    .configureLogging(signalr_1.LogLevel.Error)
                    .build();
                yield this.hubConnection.start();
                console.log("Connected to SignalR!");
                resolve();
            }
        }));
    }
    sendTextMessage({ targetUserId, message }) {
        var _a, _b, _c;
        return __awaiter(this, void 0, void 0, function* () {
            console.info("sendTextMessage", targetUserId, message);
            const MessageID = "MSG-" + (0, uuid_1.v4)();
            (_a = this.hubConnection) === null || _a === void 0 ? void 0 : _a.send("SendMessage", {
                id: MessageID,
                ownerId: (_b = this.userSession) === null || _b === void 0 ? void 0 : _b.userId,
                recipientId: targetUserId,
                senderId: (_c = this.userSession) === null || _c === void 0 ? void 0 : _c.userId,
                messageType: "Text",
                content: message,
                sendTime: new Date().toISOString(),
            });
        });
    }
    addContact({ targetUserId }) {
        var _a, _b;
        return __awaiter(this, void 0, void 0, function* () {
            console.info("addContact", targetUserId);
            const result = yield ((_a = this.hubConnection) === null || _a === void 0 ? void 0 : _a.invoke("UpdateContact", {
                id: targetUserId,
                ownerId: (_b = this.userSession) === null || _b === void 0 ? void 0 : _b.userId,
                contactStatus: "Accepted",
                isAccepted: true,
            }));
            console.log(result);
        });
    }
}
exports.Resonite = Resonite;
//# sourceMappingURL=index.js.map