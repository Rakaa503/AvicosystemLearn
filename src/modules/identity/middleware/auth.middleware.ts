import type { FastifyReply, FastifyRequest } from "fastify";

import { tokenService } from "../services/token.service";
import { userRepository } from "../repositories/user.repository";

type UserRole = "USER" | "DEVELOPER";

declare module "fastify" {
    interface FastifyRequest {
        authUser?: {
            userId: string;
            role: UserRole;
        };
    }
}

function unauthorized(
    reply: FastifyReply,
    message: string
) {
    return reply.code(401).send({
        success: false,
        error: {
            code: "UNAUTHORIZED",
            message
        }
    });
}

export async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply
) {
    const authorization = request.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
        return unauthorized(
            reply,
            "Authentication required"
        );
    }

    const token = authorization.slice(7).trim();

    if (!token) {
        return unauthorized(
            reply,
            "Invalid access token"
        );
    }

    let userId: string;

    try {
        const payload = await tokenService.verifyAccessToken(token);

        if (typeof payload.sub !== "string" || !payload.sub) {
            return unauthorized(
                reply,
                "Invalid access token"
            );
        }

        userId = payload.sub;
    } catch {
        return unauthorized(
            reply,
            "Invalid or expired access token"
        );
    }

    const user = await userRepository.findById(userId);

    if (!user || !user.isActive) {
        return unauthorized(
            reply,
            "Invalid or inactive user session"
        );
    }

    request.authUser = {
        userId: user.id,
        role: user.role
    };
}
