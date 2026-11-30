import amqp from "amqplib";
import type { ConfirmChannel, ChannelModel } from "amqplib";
import { env } from "../config/env";

let connection: ChannelModel | null = null;
let channel: ConfirmChannel | null = null;

const EXCHANGE_NAME = "avicore.events";

export async function connectRabbitMQ(): Promise<ConfirmChannel> {
    if (channel) return channel;

    connection = await amqp.connect(env.RABBITMQ_URL);
    channel = await connection.createConfirmChannel();

    await channel.assertExchange(EXCHANGE_NAME, "topic", {
        durable: true
    });

    return channel;
}

export function getRabbitMQChannel(): ConfirmChannel {
    if (!channel) {
        throw new Error("RabbitMQ channel is not initialized");
    }

    return channel;
}

export async function closeRabbitMQ(): Promise<void> {
    channel = null;

    if (connection) {
        await connection.close();
        connection = null;
    }
}

export const rabbitMQExchange = EXCHANGE_NAME;
