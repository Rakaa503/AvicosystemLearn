import type { ConfirmChannel } from "amqplib";

import {
    getRabbitMQChannel,
    rabbitMQExchange
} from "./rabbitmq";

export function createEventPublisher(
    channel: ConfirmChannel,
    exchange: string
) {
    let bufferReady: Promise<void> | null = null;

    return async function publish<T>(
        routingKey: string,
        payload: T
    ): Promise<void> {
        // Jangan publish selama buffer sebelumnya masih penuh.
        while (bufferReady) {
            await bufferReady;
        }

        let resolveDrain!: () => void;
        let rejectDrain!: (error: Error) => void;
        let drainSettled = false;

        const drainPromise = new Promise<void>((resolve, reject) => {
            resolveDrain = resolve;
            rejectDrain = reject;
        });

        const cleanupDrain = () => {
            channel.removeListener("drain", handleDrain);
            channel.removeListener("close", handleClose);
            channel.removeListener("error", handleError);
        };

        const handleDrain = () => {
            if (drainSettled) return;

            drainSettled = true;
            cleanupDrain();

            if (bufferReady === drainPromise) {
                bufferReady = null;
            }

            resolveDrain();
        };

        const handleClose = () => {
            if (drainSettled) return;

            drainSettled = true;
            cleanupDrain();

            if (bufferReady === drainPromise) {
                bufferReady = null;
            }

            rejectDrain(
                new Error("RabbitMQ channel closed before drain")
            );
        };

        const handleError = (error: Error) => {
            if (drainSettled) return;

            drainSettled = true;
            cleanupDrain();

            if (bufferReady === drainPromise) {
                bufferReady = null;
            }

            rejectDrain(error);
        };

        channel.once("drain", handleDrain);
        channel.once("close", handleClose);
        channel.once("error", handleError);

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
                Buffer.from(JSON.stringify(payload)),
                {
                    persistent: true,
                    contentType: "application/json"
                },
                (error) => {
                    if (error) {
                        rejectConfirmation(error);
                        return;
                    }

                    resolveConfirmation();
                }
            );
        } catch (error) {
            cleanupDrain();
            throw error;
        }

        if (!writable) {
            if (!drainSettled) {
                bufferReady = drainPromise;

                void drainPromise.then(
                    () => {
                        if (bufferReady === drainPromise) {
                            bufferReady = null;
                        }
                    },
                    () => {
                        if (bufferReady === drainPromise) {
                            bufferReady = null;
                        }
                    }
                );
            }

            await Promise.all([
                confirmation,
                drainPromise
            ]);
        } else {
            cleanupDrain();
            await confirmation;
        }
    };
}

let activeChannel: ConfirmChannel | null = null;

let activePublisher:
    ReturnType<typeof createEventPublisher> | null = null;

export async function publishEvent<T>(
    routingKey: string,
    payload: T
): Promise<void> {
    const channel = getRabbitMQChannel();

    if (!activePublisher || activeChannel !== channel) {
        activeChannel = channel;

        activePublisher = createEventPublisher(
            channel,
            rabbitMQExchange
        );
    }

    return activePublisher(routingKey, payload);
}
