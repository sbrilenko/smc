-- CreateEnum
CREATE TYPE "PositionStatus" AS ENUM ('ACTIVE', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PositionSide" AS ENUM ('LONG', 'SHORT');

-- CreateEnum
CREATE TYPE "ProtectionActionType" AS ENUM ('ATTACH', 'UPDATE', 'MOVE_TP', 'MOVE_SL', 'CLOSE');

-- CreateEnum
CREATE TYPE "TradingMode" AS ENUM ('spot', 'futures');

-- CreateTable
CREATE TABLE "PositionState" (
    "id" TEXT NOT NULL,
    "userRef" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "side" "PositionSide" NOT NULL DEFAULT 'LONG',
    "tradingMode" "TradingMode" NOT NULL DEFAULT 'spot',
    "entryPrice" DECIMAL(24,12) NOT NULL,
    "positionSize" DECIMAL(24,12) NOT NULL,
    "status" "PositionStatus" NOT NULL DEFAULT 'ACTIVE',
    "strategyConfig" JSONB NOT NULL,
    "currentTakeProfit" DECIMAL(24,12),
    "currentStopLoss" DECIMAL(24,12),
    "trailingDistance" DECIMAL(24,12),
    "lastActionType" "ProtectionActionType" DEFAULT 'ATTACH',
    "version" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PositionState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtectionActionLog" (
    "id" TEXT NOT NULL,
    "positionId" TEXT NOT NULL,
    "actionType" "ProtectionActionType" NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProtectionActionLog_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "ProtectionActionLog" ADD CONSTRAINT "ProtectionActionLog_positionId_fkey" FOREIGN KEY ("positionId") REFERENCES "PositionState"("id") ON DELETE CASCADE ON UPDATE CASCADE;
