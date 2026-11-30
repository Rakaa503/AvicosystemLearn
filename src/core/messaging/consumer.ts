import type {
    ConsumeMessage,
    Options
} from "amqplib";

import {
    getRabbitMQChannel,
    rabbitMQExchange
} from "./rabbitmq";

import {
    publishMessage
} from "./publisher";

const RETRY_EXCHANGE = "avicore.retry";
const DEAD_LETTER_EXCHANGE = "avicore.dead";

const RETRY_DELAYS = [
    1000,
    5000,
    15000
];

function getRetryCount(message: ConsumeMessage): number {
    const rawRetryCount = Number(
        message.properties.headers?.["x-avicore-retry"] ?? 0
    );

    if (
        !Number.isInteger(rawRetryCount) ||
        rawRetryCount < 0
    ) {
        return RETRY_DELAYS.length;
    }

    return rawRetryCount;
}

function createPublishOptions(
    message: ConsumeMessage,
    retryCount?: number
): Options.Publish {
    return {
        ...message.properties,
        persistent: true,
        headers: {
            ...(message.properties.headers ?? {}),
            ...(retryCount !== undefined
                ? { "x-avicore-retry": retryCount }
                : {})
        }
    };
}

export async function consumeEvent<T>(
    queueName: string,
    routingKey: string,
    handler: (payload: T) => Promise<void>
): Promise<void> {
    const channel = getRabbitMQChannel();

    channel.prefetch(10);

    // Exchanges
    await channel.assertExchange(
        DEAD_LETTER_EXCHANGE,
        "topic",
        { durable: true }
    );

    await channel.assertExchange(
        RETRY_EXCHANGE,
        "topic",
        { durable: true }
    );

    // Dead Letter Queue
    const deadLetterQueue = `${queueName}.dead`;

    await channel.assertQueue(deadLetterQueue, {
        durable: true
    });

    await channel.bindQueue(
        deadLetterQueue,
        DEAD_LETTER_EXCHANGE,
        `${queueName}.dead`
    );

    // Main Queue
    await channel.assertQueue(queueName, {
        durable: true,
        arguments: {
            "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE,
            "x-dead-letter-routing-key": `${queueName}.dead`
        }
    });

    await channel.bindQueue(
        queueName,
        rabbitMQExchange,
        routingKey
    );

    // Retry Queues
    for (let i = 0; i < RETRY_DELAYS.length; i++) {
        const retryQueue = `${queueName}.retry.${i + 1}`;

        await channel.assertQueue(retryQueue, {
            durable: true,
            arguments: {
                "x-message-ttl": RETRY_DELAYS[i],
                "x-dead-letter-exchange": rabbitMQExchange,
                "x-dead-letter-routing-key": routingKey
            }
        });

        await channel.bindQueue(
            retryQueue,
            RETRY_EXCHANGE,
            retryQueue
        );
    }

    async function requeueMessage(
        message: ConsumeMessage,
        error: unknown
    ): Promise<void> {
        console.error(
            `[RabbitMQ] Failed to publish retry/DLQ for ${routingKey}`,
            error
        );

        try {
            channel.nack(message, false, true);
        } catch (nackError) {
            console.error(
                "[RabbitMQ] Failed to requeue original message",
                nackError
            );
        }
    }

    async function acknowledgeMessage(
        message: ConsumeMessage
    ): Promise<void> {
        try {
            channel.ack(message);
        } catch (error) {
            // If the channel is already closed, RabbitMQ will
            // requeue messages that were not acknowledged.
            console.error(
                "[RabbitMQ] Failed to acknowledge message",
                error
            );
        }
    }

    async function handleFailure(
        message: ConsumeMessage,
        error: unknown
    ): Promise<void> {
        console.error(
            `[RabbitMQ] Failed processing ${routingKey}`,
            error
        );

        const currentRetry = getRetryCount(message);

        if (currentRetry < RETRY_DELAYS.length) {
            const nextRetry = currentRetry + 1;

            const retryQueue =
                `${queueName}.retry.${nextRetry}`;

            try {
                await publishMessage(
                    RETRY_EXCHANGE,
                    retryQueue,
                    message.content,
                    createPublishOptions(message, nextRetry)
                );
            } catch (publishError) {
                await requeueMessage(message, publishError);
                return;
            }

            // ACK only after RabbitMQ confirms retry publication.
            await acknowledgeMessage(message);

            console.warn(
                `[RabbitMQ] Message scheduled for retry ${nextRetry}/${RETRY_DELAYS.length} (${RETRY_DELAYS[nextRetry - 1]}ms)`
            );

            return;
        }

        try {
            await publishMessage(
                DEAD_LETTER_EXCHANGE,
                `${queueName}.dead`,
                message.content,
                createPublishOptions(message, currentRetry)
            );
        } catch (publishError) {
            await requeueMessage(message, publishError);
            return;
        }

        // ACK only after RabbitMQ confirms DLQ publication.
        await acknowledgeMessage(message);

        console.error(
            `[RabbitMQ] Retry exhausted for ${routingKey}`
        );
    }

    async function processMessage(
        message: ConsumeMessage
    ): Promise<void> {
        try {
            const payload = JSON.parse(
                message.content.toString()
            ) as T;

            await handler(payload);
        } catch (error) {
            await handleFailure(message, error);
            return;
        }

        await acknowledgeMessage(message);
    }

    // Consumer
    await channel.consume(queueName, (message) => {
        if (!message) return;

        void processMessage(message).catch((error) => {
            console.error(
                "[RabbitMQ] Unexpected consumer error",
                error
            );

            try {
                channel.nack(message, false, true);
            } catch (nackError) {
                console.error(
                    "[RabbitMQ] Failed to recover unprocessed message",
                    nackError
                );
            }
        });
    });
}
