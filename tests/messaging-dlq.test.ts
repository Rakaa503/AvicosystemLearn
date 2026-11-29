import { describe, test, expect } from "bun:test";
import {
    connectRabbitMQ,
    getRabbitMQChannel,
    closeRabbitMQ
} from "../src/core/messaging/rabbitmq";
import { publishEvent } from "../src/core/messaging/publisher";
import { consumeEvent } from "../src/core/messaging/consumer";

describe("RabbitMQ Retry Exhaustion / DLQ", () => {
    test(
        "routes message to DLQ after all retries fail",
        async () => {
            await connectRabbitMQ();

            const channel = getRabbitMQChannel();

            const queueName = "avicore.retry-dlq-test";
            const deadQueue = `${queueName}.dead`;
            const routingKey = "test.retry.dlq";

            let attempts = 0;
            let dlqConsumerTag: string | undefined;

            let resolveDeadLetter!: (payload: unknown) => void;

            const deadLetterReceived = new Promise<unknown>(
                (resolve) => {
                    resolveDeadLetter = resolve;
                }
            );

            try {
                await consumeEvent<{ message: string }>(
                    queueName,
                    routingKey,
                    async () => {
                        attempts++;

                        console.log(
                            `[DLQ Test] Handler attempt ${attempts}`
                        );

                        throw new Error(
                            `Intentional failure ${attempts}`
                        );
                    }
                );

                const dlqConsumer = await channel.consume(
                    deadQueue,
                    (message) => {
                        if (!message) return;

                        const payload = JSON.parse(
                            message.content.toString()
                        );

                        channel.ack(message);

                        resolveDeadLetter(payload);
                    }
                );

                dlqConsumerTag = dlqConsumer.consumerTag;

                await publishEvent(routingKey, {
                    message: "Retry exhaustion test"
                });

                const payload = await Promise.race([
                    deadLetterReceived,
                    new Promise<never>((_, reject) => {
                        setTimeout(
                            () => reject(
                                new Error("DLQ test timeout")
                            ),
                            30000
                        );
                    })
                ]);

                expect(attempts).toBe(4);

                expect(payload).toEqual({
                    message: "Retry exhaustion test"
                });

                console.log(
                    "[DLQ Test] Message successfully reached dead-letter queue"
                );
            } finally {
                if (dlqConsumerTag) {
                    await channel.cancel(dlqConsumerTag);
                }

                for (const queue of [
                    queueName,
                    deadQueue,
                    `${queueName}.retry.1`,
                    `${queueName}.retry.2`,
                    `${queueName}.retry.3`
                ]) {
                    await channel.deleteQueue(queue);
                }

                await closeRabbitMQ();
            }
        },
        40000
    );
});
