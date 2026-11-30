import type { ConfirmChannel, Options } from "amqplib";

import {
    getRabbitMQChannel,
    rabbitMQExchange
} from "./rabbitmq";

function createDrainWaiter(channel: ConfirmChannel) {
    let resolvePromise!: () => void;
    let rejectPromise!: (error: Error) => void;
    let settled = false;

    const promise = new Promise<void>((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
    });

    // Mark rejection as handled even if publish() does not need to wait.
    void promise.catch(() => undefined);

    const cleanup = () => {
        channel.removeListener("drain", onDrain);
        channel.removeListener("close", onClose);
        channel.removeListener("error", onError);
    };

    const onDrain = () => {
        if (settled) return;

        settled = true;
        cleanup();
        resolvePromise();
    };

    const onClose = () => {
        if (settled) return;

        settled = true;
        cleanup();

        rejectPromise(
            new Error("RabbitMQ channel closed before drain")
        );
    };

    const onError = (error: Error) => {
        if (settled) return;

        settled = true;
        cleanup();
        rejectPromise(error);
    };

    channel.once("drain", onDrain);
    channel.once("close", onClose);
    channel.once("error", onError);

    return {
        promise,

        cancel() {
            if (settled) return;

            settled = true;
            cleanup();
            resolvePromise();
        }
    };
}

export function createMessagePublisher(channel: ConfirmChannel) {
    let bufferReady: Promise<void> | null = null;

    return async function publishMessage(
        exchange: string,
        routingKey: string,
        content: Buffer,
        options: Options.Publish
    ): Promise<void> {
        while (bufferReady) {
            await bufferReady;
        }

        const drainWaiter = createDrainWaiter(channel);

        let resolveConfirmation!: () => void;
        let rejectConfirmation!: (error: Error) => void;

        const confirmation = new Promise<void>((resolve, reject) => {
            resolveConfirmation = resolve;
            rejectConfirmation = reject;
        });

        let writable: boolean;

        try {
            writable = channel.publish(
                exchange,
                routingKey,
                content,
                options,
                (error) => {
                    if (error) {
                        rejectConfirmation(error);
                        return;
                    }

                    resolveConfirmation();
                }
            );
        } catch (error) {
            drainWaiter.cancel();
            throw error;
        }

        if (!writable) {
            const pendingDrain = drainWaiter.promise;

            bufferReady = pendingDrain;

            void pendingDrain.then(
                () => {
                    if (bufferReady === pendingDrain) {
                        bufferReady = null;
                    }
                },
                () => {
                    if (bufferReady === pendingDrain) {
                        bufferReady = null;
                    }
                }
            );

            await Promise.all([
                confirmation,
                pendingDrain
            ]);

            return;
        }

        drainWaiter.cancel();

        await confirmation;
    };
}

export function createEventPublisher(
    channel: ConfirmChannel,
    exchange: string
) {
    const publish = createMessagePublisher(channel);

    return async function publishEvent<T>(
        routingKey: string,
        payload: T
    ): Promise<void> {
        await publish(
            exchange,
            routingKey,
            Buffer.from(JSON.stringify(payload)),
            {
                persistent: true,
                contentType: "application/json"
            }
        );
    };
}

let activeChannel: ConfirmChannel | null = null;

let activePublisher:
    ReturnType<typeof createMessagePublisher> | null = null;

function getActivePublisher() {
    const channel = getRabbitMQChannel();

    if (!activePublisher || activeChannel !== channel) {
        activeChannel = channel;
        activePublisher = createMessagePublisher(channel);
    }

    return activePublisher;
}

export async function publishMessage(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Options.Publish
): Promise<void> {
    return getActivePublisher()(
        exchange,
        routingKey,
        content,
        options
    );
}

export async function publishEvent<T>(
    routingKey: string,
    payload: T
): Promise<void> {
    return publishMessage(
        rabbitMQExchange,
        routingKey,
        Buffer.from(JSON.stringify(payload)),
        {
            persistent: true,
            contentType: "application/json"
        }
    );
}
