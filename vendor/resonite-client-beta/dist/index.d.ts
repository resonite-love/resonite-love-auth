import { HubConnection } from "@microsoft/signalr";
type ResoniteSessionType = {
    userId: string;
    token: string;
};
export declare class Resonite {
    userSession?: ResoniteSessionType;
    hubConnection?: HubConnection;
    private credentials?;
    private connecting?;
    login(credentials: {
        username: string;
        password: string;
    }): Promise<void>;
    private reconnect;
    private connect;
    private connection;
    sendTextMessage({ targetUserId, message }: {
        targetUserId: string;
        message: string;
    }): Promise<void>;
    addContact({ targetUserId }: {
        targetUserId: string;
    }): Promise<void>;
}
export {};
