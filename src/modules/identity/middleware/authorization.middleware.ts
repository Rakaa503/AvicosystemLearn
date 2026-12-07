import type { FastifyReply, FastifyRequest } from "fastify";

type UserRole = "USER" | "DEVELOPER";

export function authorize(...allowedRoles: UserRole[]) {
    return async function (
        request: FastifyRequest,
        reply: FastifyReply
    ) {
        const currentUser = request.authUser;

        if (!currentUser?.userId || !currentUser.role) {
            return reply.code(401).send({
                success: false,
                error: {
                    code: "UNAUTHORIZED",
                    message: "Authentication required"
                }
            });
        }

        if (!allowedRoles.includes(currentUser.role)) {
            return reply.code(403).send({
                success: false,
                error: {
                    code: "FORBIDDEN",
                    message: "Insufficient permissions"
                }
            });
        }
    };
}
