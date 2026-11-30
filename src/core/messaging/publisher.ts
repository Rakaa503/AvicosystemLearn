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
        channel.publish(
            rabbitMQExchange,
            routingKey,
            Buffer.from(JSON.stringify(payload)),
            {
                persistent: true,
                contentType: "application/json"
            },
            (error) => {
                if (error) {
                    reject(error);
                    return;
                }

                resolve();
            }
        );
    });
}
