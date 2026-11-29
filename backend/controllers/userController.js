import { prisma } from '../db/index.js';
import bcrypt from 'bcryptjs';
import { ApiError } from '../utils/ApiError.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Change the current user's password (requires the current password).
const changePassword = asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) throw new ApiError(404, "User not found");

    // Google-only accounts have no password set.
    if (!user.password) {
        throw new ApiError(400, "This account uses Google sign-in and has no password to change.");
    }

    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) throw new ApiError(401, "Current password is incorrect");

    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id: req.user.id }, data: { password: hashed } });

    res.json(new ApiResponse(200, { ok: true }, "Password updated successfully"));
});

// Permanently closes the authenticated account while retaining anonymized
// shared session history for the other participant.
const deleteAccount = asyncHandler(async (req, res) => {
    const { confirmation, currentPassword } = req.body;
    if (confirmation !== 'DELETE') {
        throw new ApiError(400, 'Type DELETE to confirm account deletion');
    }

    const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: { id: true, password: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        throw new ApiError(404, 'Account not found');
    }

    if (user.password) {
        if (!currentPassword) {
            throw new ApiError(400, 'Current password is required');
        }
        const valid = await bcrypt.compare(currentPassword, user.password);
        if (!valid) throw new ApiError(401, 'Current password is incorrect');
    }

    const anonymizedEmail = `deleted-${user.id}@exchango.invalid`;
    await prisma.$transaction(async (tx) => {
        const deletedAt = new Date();
        const claim = await tx.user.updateMany({
            where: { id: user.id, deletedAt: null },
            data: { deletedAt }
        });

        if (claim.count !== 1) {
            throw new ApiError(409, 'Account has already been deleted');
        }

        // Remove data owned only by this account.
        await tx.skill.deleteMany({ where: { userId: user.id } });
        await tx.availabilitySlot.deleteMany({ where: { userId: user.id } });
        await tx.notification.deleteMany({ where: { userId: user.id } });
        await tx.sessionRead.deleteMany({ where: { userId: user.id } });

        // Remove authored personal content while preserving the other
        // participant's messages and reviews received by this account.
        await tx.chatMessage.deleteMany({ where: { senderId: user.id } });
        await tx.review.deleteMany({ where: { reviewerId: user.id } });
        await tx.timeProposal.deleteMany({ where: { proposedById: user.id } });

        // Keep shared sessions, received reviews, and no-show history, but
        // make the retained user row non-identifying and invalidate all JWTs.
        await tx.user.update({
            where: { id: user.id },
            data: {
                name: 'Deleted user',
                email: anonymizedEmail,
                password: null,
                googleId: null,
                credits: 0,
                bio: null,
                avatar: null,
                warnings: 0,
                banned: false,
                bannedAt: null,
                isAdmin: false,
                deletedAt
            }
        });
    });

    res.json(new ApiResponse(200, { ok: true }, 'Account deleted successfully'));
});

const getProfile = asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { skills: true },
      omit: { password: true }
    });
    
    if (!user) {
        throw new ApiError(404, "User not found");
    }
    
    res.json(new ApiResponse(200, user, "User profile fetched successfully"));
});

const updateProfile = asyncHandler(async (req, res) => {
    const { bio, skillsToTeach, skillsToLearn } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });

    if (!user) {
        throw new ApiError(404, "User not found");
    }

    // Replace bio + skills atomically so a failure can't wipe data partway.
    const updatedUser = await prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
            where: { id: req.user.id },
            data: { bio }
        });

        if (skillsToTeach || skillsToLearn) {
            await tx.skill.deleteMany({ where: { userId: req.user.id } });

            const newSkills = [];
            if (Array.isArray(skillsToTeach)) {
                skillsToTeach.forEach((raw) => {
                    const name = String(raw).trim();
                    if (name) newSkills.push({ userId: req.user.id, name, type: 'TEACH' });
                });
            }
            if (Array.isArray(skillsToLearn)) {
                skillsToLearn.forEach((raw) => {
                    const name = String(raw).trim();
                    if (name) newSkills.push({ userId: req.user.id, name, type: 'LEARN' });
                });
            }
            if (newSkills.length > 0) {
                await tx.skill.createMany({ data: newSkills });
            }
        }

        return tx.user.findUnique({
            where: { id: req.user.id },
            include: { skills: true },
            omit: { password: true }
        });
    });

    res.json(new ApiResponse(200, updatedUser, "Profile updated successfully"));
});

const getPublicProfile = asyncHandler(async (req, res) => {
    const { userId } = req.params;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        bio: true,
        avatar: true,
        credits: true,
        createdAt: true,
        skills: {
          select: { id: true, name: true, type: true, category: true }
        }
      }
    });

    if (!user) {
        throw new ApiError(404, "User not found");
    }

    res.json(new ApiResponse(200, user, "Public profile fetched successfully"));
});

export { getProfile, updateProfile, getPublicProfile, changePassword, deleteAccount };
