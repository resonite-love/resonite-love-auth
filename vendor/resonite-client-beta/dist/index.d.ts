import { HubConnection } from "@microsoft/signalr";
type ResoniteSessionType = {
    userId: string;
    token: string;
};
export declare class Resonite {
    userSession?: ResoniteSessionType;
    hubConnection?: HubConnection;
    constructor();
    login({ username, password }: {
        username: string;
        password: string;
    }): Promise<void>;
    sendTextMessage({ targetUserId, message }: {
        targetUserId: string;
        message: string;
    }): Promise<void>;
    addContact({ targetUserId }: {
        targetUserId: string;
    }): Promise<void>;
}
export {};
