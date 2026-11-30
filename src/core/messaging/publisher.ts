import {
    getRabbitMQChannel,
    rabbitMQExchange
} from "./rabbitmq";

export async function publishEvent<T>(
    routingKey: string,
    payload: T
): Promise<void> {
    const channel = getRabbitMQChannel();

    await new Promise<void>((resolve, reject) => {
        let publishReturned = false;
        let brokerConfirmed = false;
        let bufferDrained = true;
        let settled = false;

        const cleanup = () => {
            channel.removeListener("drain", handleDrain);
            channel.removeListener("close", handleClose);
            channel.removeListener("error", handleError);
        };

        const fail = (error: unknown) => {
            if (settled) return;

            settled = true;
            cleanup();

            reject(
                error instanceof Error
                    ? error
                    : new Error(String(error))
            );
        };

        const complete = () => {
            if (
                settled ||
                !publishReturned ||
                !brokerConfirmed ||
                !bufferDrained
            ) {
                return;
            }

            settled = true;
            cleanup();
            resolve();
        };

        const handleDrain = () => {
            bufferDrained = true;
            complete();
        };

        const handleClose = () => {
            fail(
                new Error(
                    "RabbitMQ channel closed before publish completed"
                )
            );
        };

        const handleError = (error: Error) => {
            fail(error);
        };

        channel.once("close", handleClose);
        channel.once("error", handleError);

        try {
            const writable = channel.publish(
                rabbitMQExchange,
                routingKey,
                Buffer.from(JSON.stringify(payload)),
                {
                    persistent: true,
                    contentType: "application/json"
                },
                (error) => {
                    if (error) {
                        fail(error);
                        return;
                    }

                    brokerConfirmed = true;
                    complete();
                }
            );

            publishReturned = true;

            if (!writable) {
                bufferDrained = false;

                channel.once("drain", handleDrain);
            }

            complete();
        } catch (error) {
            fail(error);
        }
    });
}
