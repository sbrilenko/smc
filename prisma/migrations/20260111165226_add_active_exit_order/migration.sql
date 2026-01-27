-- AlterTable
ALTER TABLE "PositionState" ADD COLUMN     "activeExitOrderId" TEXT,
ADD COLUMN     "activeExitPrice" DECIMAL(24,12);
