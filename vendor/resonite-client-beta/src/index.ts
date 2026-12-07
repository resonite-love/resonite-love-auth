import axios from "axios";
import {v4 as uuidv4} from "uuid";
import {HttpTransportType, HubConnection, HubConnectionBuilder, LogLevel} from "@microsoft/signalr";

type Response<T> = { status: "error" } | { status: "success"; data: T };

type ResoniteSessionType = {
    userId: string;
    token: string;
}
const postUserSession = async ({username, password}: {
    username: string;
    password: string;
}): Promise<Response<{ userId: string; token: string; expire: string }>> => {
    try {
        return {
            status: "success",
            data: (
                await axios.post(
                    "https://api.resonite.com/userSessions",
                    {
                        username,
                        authentication: {$type: "password", password},
                        secretMachineId: uuidv4(),
                        rememberMe: true,
                    },
                    {
                        headers: {
                            UID: Array.from({length: 64}, () =>
                                Math.floor(Math.random() * 10).toString()
                            ).join(""),
                        },
                    }
                )
            )?.data?.entity,
        };
    } catch (e) {
        console.error(e);
        return {status: "error"};
    }
};

const getAuthHeader = (
    userSession: ResoniteSessionType
) => {
    return {
        Authorization: `res ${userSession.userId}:${userSession.token}`,
    };
};

const apiNegotiateHub = async ({userSession}: {
    userSession: ResoniteSessionType;
}) => {
    return (
        await axios.post(
            `https://api.resonite.com/hub/negotiate`,
            {},
            {headers: getAuthHeader(userSession)}
        )
    ).data;
};

export class Resonite {
    userSession?: ResoniteSessionType;
    hubConnection?: HubConnection;

    constructor() {
    }

    login({username, password}: { username: string, password: string }): Promise<void> {
        return new Promise(async (resolve, reject) => {
            const response = await postUserSession({username, password});
            if (response.status === "error") {
                reject();
            } else {
                this.userSession = response.data;

                console.log("apiConnectHub")
                const data = await apiNegotiateHub({userSession: this.userSession});
                console.log("res=", JSON.stringify(data));

                this.hubConnection = new HubConnectionBuilder()
                    .withUrl("https://api.resonite.com/hub", {
                        headers: {
                            ...getAuthHeader(this.userSession),
                            UID: "3938864707906751945764780632753630221639192417011504763765762929",
                            SecretClientAccessKey: "",
                        },
                        skipNegotiation: true,
                        transport: HttpTransportType.WebSockets,
                    })
                    .configureLogging(LogLevel.Error)
                    .build();
                await this.hubConnection.start()
                console.log("Connected to SignalR!")
                resolve();
            }
        })
    }

    async sendTextMessage({targetUserId, message}: {
        targetUserId: string;
        message: string;
    }) {
        console.info("sendTextMessage", targetUserId, message);
        const MessageID = "MSG-" + uuidv4();
        this.hubConnection?.send("SendMessage", {
            id: MessageID,
            ownerId: this.userSession?.userId,
            recipientId: targetUserId,
            senderId: this.userSession?.userId,
            messageType: "Text",
            content: message,
            sendTime: new Date().toISOString(),
        })
    }

    async addContact({targetUserId}: { targetUserId: string }) {
        console.info("addContact", targetUserId);
        const result = await this.hubConnection?.invoke("UpdateContact", {
            id: targetUserId,
            ownerId: this.userSession?.userId,
            contactStatus: "Accepted",
            isAccepted: true,
        })
        console.log(result)
    }
}
