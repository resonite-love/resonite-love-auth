import axios from "axios";
import {v4 as uuidv4} from "uuid";
import {HttpTransportType, HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel} from "@microsoft/signalr";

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
                        timeout: 15000,
                        headers: {
                            UID: Array.from({length: 64}, () =>
                                Math.floor(Math.random() * 10).toString()
                            ).join(""),
                        },
                    }
                )
            )?.data?.entity,
        };
    } catch {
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
            {headers: getAuthHeader(userSession), timeout: 15000}
        )
    ).data;
};

export class Resonite {
    userSession?: ResoniteSessionType;
    hubConnection?: HubConnection;
    private credentials?: {username: string; password: string};
    private connecting?: Promise<void>;

    async login(credentials: {username: string; password: string}): Promise<void> {
        this.credentials = {...credentials};
        await this.reconnect();
    }

    private reconnect(): Promise<void> {
        if (!this.connecting) {
            this.connecting = this.connect().finally(() => { this.connecting = undefined; });
        }
        return this.connecting;
    }

    private async connect(): Promise<void> {
        if (!this.credentials) throw new Error('Resonite login is required');
        const previous = this.hubConnection;
        this.hubConnection = undefined;
        this.userSession = undefined;
        await previous?.stop();
        const response = await postUserSession(this.credentials);
        if (response.status === 'error' || !response.data?.userId || !response.data?.token) {
            throw new Error('Resonite authentication is unavailable');
        }
        this.userSession = response.data;
        try {
            await apiNegotiateHub({userSession: this.userSession});
            const connection = new HubConnectionBuilder()
                .withUrl("https://api.resonite.com/hub", {
                    headers: {
                        ...getAuthHeader(this.userSession),
                        UID: "3938864707906751945764780632753630221639192417011504763765762929",
                        SecretClientAccessKey: "",
                    },
                    skipNegotiation: true,
                    transport: HttpTransportType.WebSockets,
                })
                .withAutomaticReconnect()
                .configureLogging(LogLevel.Error)
                .build();
            this.hubConnection = connection;
            await connection.start();
        } catch {
            await this.hubConnection?.stop().catch(() => {});
            this.hubConnection = undefined;
            this.userSession = undefined;
            throw new Error('Resonite connection is unavailable');
        }
    }

    private async connection(): Promise<HubConnection> {
        if (this.hubConnection?.state !== HubConnectionState.Connected) await this.reconnect();
        if (this.hubConnection?.state !== HubConnectionState.Connected) {
            throw new Error('Resonite connection is unavailable');
        }
        return this.hubConnection;
    }

    async sendTextMessage({targetUserId, message}: {
        targetUserId: string;
        message: string;
    }) {
        const connection = await this.connection();
        const MessageID = "MSG-" + uuidv4();
        await connection.send("SendMessage", {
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
        const connection = await this.connection();
        await connection.invoke("UpdateContact", {
            id: targetUserId,
            ownerId: this.userSession?.userId,
            contactStatus: "Accepted",
            isAccepted: true,
        })
    }
}
