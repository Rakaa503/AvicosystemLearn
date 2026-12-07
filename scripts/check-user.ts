import { prisma } from "../src/core/database/prisma";

const email = (process.argv[2] ?? "").trim().toLowerCase();

if (!email) {
    throw new Error("Email is required");
}

try {
    await prisma.$connect();

    const user = await prisma.user.findUnique({
        where: { email },
        select: {
            id: true,
            email: true,
            username: true,
            role: true,
            isActive: true
        }
    });

    if (!user) {
        console.log("Account not found in current database.");
    } else {
        console.log("Account found:");
        console.table([user]);
    }
} finally {
    await prisma.$disconnect();
}
