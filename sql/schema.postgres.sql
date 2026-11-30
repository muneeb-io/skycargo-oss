-- ============================================================
-- SkyCargo OSS — PostgreSQL schema (production dialect)
-- Standalone DDL — bootstraps a full ACMS database WITHOUT Prisma.
--
-- Generated from prisma/schema.prisma (SQLite source DDL via
-- `prisma migrate diff`, translated to PostgreSQL by scripts/sqlite-to-pg.py).
-- Type mapping: TEXT→TEXT · DATETIME→TIMESTAMPTZ(3) · REAL→DOUBLE PRECISION.
-- The schema has no enums / Decimal / BigInt fields, so the mapping is lossless.
--
-- Usage:
--   createdb aircargo && psql -d aircargo -f sql/schema.postgres.sql
-- (For the managed Prisma workflow use `bun run db:push` instead —
--  both paths produce the same structures.)
-- ============================================================

-- ============================================================
-- SkyCargo OSS — SQLite schema (dev dialect)
-- Standalone DDL — bootstraps a full ACMS database WITHOUT Prisma.
--
-- Generated from prisma/schema.prisma via `prisma migrate diff`.
-- Do not hand-edit: regenerate, then revalidate.
--
-- Regenerate:
--   npx prisma migrate diff --from-empty \
--     --to-schema-datamodel prisma/schema.prisma --script \
--     > sql/schema.sqlite.sql
--   python3 scripts/sqlite-to-pg.py      # refresh the PG twin
--
-- Usage:
--   sqlite3 aircargo.db < sql/schema.sqlite.sql
--   bun prisma/seed.ts                   # optional demo/master data
-- (For the managed Prisma workflow use `bun run db:push` instead —
--  both paths produce the same structures.)
--
-- Guardrail:
--   python3 scripts/validate_ddl.py
--   (executes this file on a scratch SQLite DB, checks it covers
--    every model declared in prisma/schema.prisma — catches drift)
-- ============================================================

-- CreateTable
CREATE TABLE "Airport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "iata" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "eCustoms" BOOLEAN NOT NULL DEFAULT false,
    "zoneCode" TEXT,
    CONSTRAINT "Airport_zoneCode_fkey" FOREIGN KEY ("zoneCode") REFERENCES "Zone" ("code") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Zone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "EdiAddress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'SITA',
    "endpoint" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "airlineCode" TEXT NOT NULL DEFAULT 'SQX',
    "station" TEXT,
    "zoneCode" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EdiAddress_zoneCode_fkey" FOREIGN KEY ("zoneCode") REFERENCES "Zone" ("code") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RoutingRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "messageType" TEXT NOT NULL,
    "leg" TEXT NOT NULL DEFAULT 'DESTINATION',
    "scope" TEXT NOT NULL DEFAULT 'STATION',
    "scopeValue" TEXT NOT NULL DEFAULT '*',
    "addressId" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RoutingRule_addressId_fkey" FOREIGN KEY ("addressId") REFERENCES "EdiAddress" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AircraftType" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "maxPayloadKg" DOUBLE PRECISION NOT NULL,
    "maxVolumeM3" DOUBLE PRECISION NOT NULL,
    "uldPositions" INTEGER NOT NULL,
    "allowedUldTypes" TEXT NOT NULL DEFAULT '[]'
);

-- CreateTable
CREATE TABLE "AircraftProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "iataCode" TEXT,
    "category" TEXT NOT NULL DEFAULT 'PASSENGER',
    "carrierCode" TEXT,
    "registration" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "effectiveFrom" TIMESTAMPTZ(3),
    "defaultWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "defaultVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "freeSaleWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "freeSaleVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ffrWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ffrVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxPayloadKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overbookWeightPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overbookVolumePct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "allowedUldTypes" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "AircraftProfilePosition" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "deck" TEXT NOT NULL DEFAULT 'LOWER',
    "name" TEXT NOT NULL,
    "uldType" TEXT,
    "maxWeightKg" DOUBLE PRECISION,
    "maxVolumeM3" DOUBLE PRECISION,
    "seq" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AircraftProfilePosition_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AircraftProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Participant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT,
    "cassAgent" BOOLEAN NOT NULL DEFAULT false,
    "cassId" TEXT,
    "branchCode" TEXT,
    "misCode" TEXT,
    "zip" TEXT,
    "fax" TEXT,
    "accountNo" TEXT,
    "vatNo" TEXT,
    "taxNo" TEXT,
    "iataCommissionPct" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "invoiceDueDays" INTEGER NOT NULL DEFAULT 30,
    "billingAgent" TEXT,
    "signedEdiAgreement" BOOLEAN NOT NULL DEFAULT false,
    "importAgent" BOOLEAN NOT NULL DEFAULT false,
    "noInvoice" BOOLEAN NOT NULL DEFAULT false,
    "remarks" TEXT,
    "creditLimit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "loyaltyScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "participantId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastName" TEXT,
    "firstName" TEXT,
    "middleInitial" TEXT,
    "allowNonSso" BOOLEAN NOT NULL DEFAULT true,
    "employeeNo" TEXT,
    "managerEmployeeNo" TEXT,
    "jobTitle" TEXT,
    "language" TEXT NOT NULL DEFAULT 'EN',
    "phone" TEXT,
    "remarks" TEXT,
    "dutyText" TEXT,
    "untilDate" TIMESTAMPTZ(3),
    "lastUseAt" TIMESTAMPTZ(3),
    "forCarrier" TEXT,
    "defaultCarrier" TEXT,
    "carrierGroup" TEXT,
    "cashBox" TEXT,
    "moduleKey" TEXT,
    "agentParticipantId" TEXT,
    "isGuest" BOOLEAN NOT NULL DEFAULT false,
    "customsRef" TEXT,
    "office" TEXT,
    "station" TEXT,
    "accountStationList" BOOLEAN NOT NULL DEFAULT false,
    "pwdNoExpiration" BOOLEAN NOT NULL DEFAULT false,
    "pwdSetAt" TIMESTAMPTZ(3),
    CONSTRAINT "User_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "User_agentParticipantId_fkey" FOREIGN KEY ("agentParticipantId") REFERENCES "Participant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UserStation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "station" TEXT NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "UserStation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Schedule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "flightNo" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "daysOfWeek" TEXT NOT NULL,
    "stdTime" TEXT NOT NULL,
    "staTime" TEXT NOT NULL,
    "aircraftTypeCode" TEXT NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3) NOT NULL,
    "rotation" TEXT,
    "legNo" TEXT,
    "depUtcOffset" TEXT,
    "arrUtcOffset" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "source" TEXT NOT NULL DEFAULT 'SSIM',
    "remarks" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Flight" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "flightNo" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "std" TIMESTAMPTZ(3) NOT NULL,
    "sta" TIMESTAMPTZ(3) NOT NULL,
    "aircraftTypeCode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "maxPayloadKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "uldPositions" INTEGER NOT NULL DEFAULT 0,
    "scheduleId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Flight_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "Schedule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Booking" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "flightId" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "grossWeightKg" DOUBLE PRECISION NOT NULL,
    "volumeM3" DOUBLE PRECISION NOT NULL,
    "commodityCode" TEXT NOT NULL DEFAULT 'GEN',
    "commodityDescription" TEXT NOT NULL DEFAULT '',
    "specialHandlingCodes" TEXT NOT NULL DEFAULT '',
    "isAllotment" BOOLEAN NOT NULL DEFAULT false,
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "templateName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paymentTerms" TEXT NOT NULL DEFAULT 'PREPAID',
    "quotedTotalCharge" DOUBLE PRECISION,
    "quotedCurrency" TEXT NOT NULL DEFAULT 'USD',
    "createdBy" TEXT,
    "awbId" TEXT,
    "isDgr" BOOLEAN NOT NULL DEFAULT false,
    "dgrDetails" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "requestedAwbNumber" TEXT,
    "srn" TEXT,
    "externalRef" TEXT,
    "placiStatus" TEXT,
    "customsStatus" TEXT,
    "shipmentType" TEXT NOT NULL DEFAULT 'DIRECT',
    "slac" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "chargeWeightOverrideKg" DOUBLE PRECISION,
    "shipperName" TEXT NOT NULL DEFAULT '',
    "consigneeName" TEXT NOT NULL DEFAULT '',
    "product" TEXT,
    "priceClass" TEXT NOT NULL DEFAULT 'STANDARD',
    "handlingNotes" TEXT NOT NULL DEFAULT '',
    "osi" TEXT NOT NULL DEFAULT '',
    "iataNote" TEXT NOT NULL DEFAULT '',
    "remarks" TEXT NOT NULL DEFAULT '',
    "eAwb" BOOLEAN NOT NULL DEFAULT true,
    "cargoParts" TEXT,
    "dimUnit" TEXT NOT NULL DEFAULT 'CM',
    "dimensions" TEXT,
    CONSTRAINT "Booking_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AwbStock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "prefix" TEXT NOT NULL,
    "rangeStart" TEXT NOT NULL,
    "rangeEnd" TEXT NOT NULL,
    "nextSerial" TEXT NOT NULL,
    "assignedTo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_STOCK',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Awb" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" TEXT NOT NULL,
    "airlinePrefix" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "checkDigit" INTEGER NOT NULL,
    "isNeutral" BOOLEAN NOT NULL DEFAULT false,
    "eAwb" BOOLEAN NOT NULL DEFAULT true,
    "stockId" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "agentId" TEXT,
    "shipperName" TEXT NOT NULL DEFAULT '',
    "shipperAddress" TEXT NOT NULL DEFAULT '',
    "consigneeName" TEXT NOT NULL DEFAULT '',
    "consigneeAddress" TEXT NOT NULL DEFAULT '',
    "handlingInfo" TEXT NOT NULL DEFAULT '',
    "pieces" INTEGER NOT NULL,
    "grossWeightKg" DOUBLE PRECISION NOT NULL,
    "volumeM3" DOUBLE PRECISION NOT NULL,
    "chargeableWeightKg" DOUBLE PRECISION NOT NULL,
    "volumetricWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "commodityCode" TEXT NOT NULL DEFAULT 'GEN',
    "specialHandlingCodes" TEXT NOT NULL DEFAULT '',
    "declaredValueCarriage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "declaredValueCustoms" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "insuranceValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "weightCharge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "valuationCharge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otherChargesDueAgent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otherChargesDueCarrier" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCharge" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paymentTerms" TEXT NOT NULL DEFAULT 'PREPAID',
    "ratingDetails" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "ccaCount" INTEGER NOT NULL DEFAULT 0,
    "cassSettled" BOOLEAN NOT NULL DEFAULT false,
    "isDgr" BOOLEAN NOT NULL DEFAULT false,
    "dgrDetails" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "issuingCarrierName" TEXT NOT NULL DEFAULT '',
    "issuingCarrierAddress" TEXT NOT NULL DEFAULT '',
    "shipperAccountNumber" TEXT NOT NULL DEFAULT '',
    "shipperTel" TEXT NOT NULL DEFAULT '',
    "consigneeAccountNumber" TEXT NOT NULL DEFAULT '',
    "consigneeTel" TEXT NOT NULL DEFAULT '',
    "agentName" TEXT NOT NULL DEFAULT '',
    "agentCity" TEXT NOT NULL DEFAULT '',
    "agentIataCode" TEXT NOT NULL DEFAULT '',
    "agentAccountNumber" TEXT NOT NULL DEFAULT '',
    "requestedRouting" TEXT NOT NULL DEFAULT '',
    "accountingInformation" TEXT NOT NULL DEFAULT '',
    "routingTo1" TEXT NOT NULL DEFAULT '',
    "routingBy1" TEXT NOT NULL DEFAULT '',
    "routingTo2" TEXT NOT NULL DEFAULT '',
    "routingBy2" TEXT NOT NULL DEFAULT '',
    "routingAirportOfDest" TEXT NOT NULL DEFAULT '',
    "chargesCode" TEXT NOT NULL DEFAULT '',
    "awbFlightNo" TEXT NOT NULL DEFAULT '',
    "awbFlightDate" TIMESTAMPTZ(3),
    "executionDate" TIMESTAMPTZ(3),
    "executionPlace" TEXT NOT NULL DEFAULT '',
    "shipperSignature" TEXT NOT NULL DEFAULT '',
    "carrierSignature" TEXT NOT NULL DEFAULT '',
    "ociData" TEXT,
    "slacPieces" INTEGER,
    "rcvPieces" INTEGER,
    "rcvWeightKg" DOUBLE PRECISION,
    "rcvVolumeM3" DOUBLE PRECISION,
    "manifestDest" TEXT,
    "securityStatus" TEXT,
    "xrayDone" BOOLEAN NOT NULL DEFAULT false,
    "dgrChecked" BOOLEAN NOT NULL DEFAULT false,
    "unCount" INTEGER,
    "osiInfo" TEXT NOT NULL DEFAULT '',
    "acceptanceRemarks" TEXT NOT NULL DEFAULT '',
    "manifestRemarks" TEXT NOT NULL DEFAULT '',
    "fblOriginInfo" TEXT NOT NULL DEFAULT '',
    "priority" TEXT NOT NULL DEFAULT 'N',
    "acceptedLocation" TEXT,
    "acceptedAt" TIMESTAMPTZ(3),
    "acceptedBy" TEXT,
    "screeningMethods" TEXT NOT NULL DEFAULT '',
    "screeningRemarks" TEXT NOT NULL DEFAULT '',
    "shipperEmail" TEXT NOT NULL DEFAULT '',
    "consigneeEmail" TEXT NOT NULL DEFAULT '',
    "notifyShipper" BOOLEAN NOT NULL DEFAULT false,
    "notifyConsignee" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "Awb_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "AwbStock" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Awb_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Participant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AwbLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "awbId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL DEFAULT 1,
    "pieces" INTEGER NOT NULL,
    "uldRef" TEXT NOT NULL DEFAULT '',
    "weightCode" TEXT NOT NULL DEFAULT 'K',
    "grossWeightKg" DOUBLE PRECISION NOT NULL,
    "rateClass" TEXT NOT NULL DEFAULT 'N',
    "commodityItemNo" TEXT NOT NULL DEFAULT '',
    "chargeableWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ratePerKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "natureOfGoods" TEXT NOT NULL DEFAULT '',
    "hsCode" TEXT NOT NULL DEFAULT '',
    "dimensions" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AwbLine_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "OtherCharge" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "awbId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "amount" DOUBLE PRECISION NOT NULL,
    "dueTo" TEXT NOT NULL DEFAULT 'C',
    "paymentTerms" TEXT NOT NULL DEFAULT 'PREPAID',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OtherCharge_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Cca" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ccaNumber" TEXT NOT NULL,
    "awbId" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL DEFAULT 'RT',
    "originalJson" TEXT NOT NULL DEFAULT '{}',
    "revisedJson" TEXT NOT NULL DEFAULT '{}',
    "originalTotal" DOUBLE PRECISION NOT NULL,
    "revisedTotal" DOUBLE PRECISION NOT NULL,
    "diffAmount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "reason" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issuedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Cca_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PrintLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "refLabel" TEXT NOT NULL DEFAULT '',
    "printedBy" TEXT NOT NULL DEFAULT '',
    "station" TEXT NOT NULL DEFAULT '',
    "copies" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "HouseAwb" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "number" TEXT NOT NULL,
    "masterAwbId" TEXT NOT NULL,
    "forwarderCode" TEXT,
    "pieces" INTEGER NOT NULL,
    "grossWeightKg" DOUBLE PRECISION NOT NULL,
    "volumeM3" DOUBLE PRECISION NOT NULL,
    "shipperName" TEXT NOT NULL DEFAULT '',
    "consigneeName" TEXT NOT NULL DEFAULT '',
    "commodityDescription" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HouseAwb_masterAwbId_fkey" FOREIGN KEY ("masterAwbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Uld" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "owner" TEXT NOT NULL DEFAULT 'SQX',
    "tareWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxGrossWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 1588,
    "maxVolumeM3" DOUBLE PRECISION NOT NULL DEFAULT 4.3,
    "compatibleAircraft" TEXT NOT NULL DEFAULT '[]',
    "location" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "remarks" TEXT,
    "storageLocation" TEXT,
    "destination" TEXT,
    "via" TEXT,
    "deferDest" TEXT,
    "loadIndicator" TEXT,
    "stackUld" BOOLEAN NOT NULL DEFAULT false,
    "contourCode" TEXT,
    "contourDesc" TEXT,
    "manifestRemarks" TEXT,
    "scaleWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "eqpWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "hist" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "UldAssignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "uldId" TEXT NOT NULL,
    "flightId" TEXT,
    "awbId" TEXT,
    "position" TEXT,
    "pieces" INTEGER NOT NULL,
    "weightKg" DOUBLE PRECISION NOT NULL,
    "volumeM3" DOUBLE PRECISION NOT NULL,
    "shc" TEXT NOT NULL DEFAULT '',
    "rampDelivery" BOOLEAN NOT NULL DEFAULT false,
    "buildUpStatus" TEXT NOT NULL DEFAULT 'PLANNED',
    "receivedPieces" INTEGER,
    "receivedWeightKg" DOUBLE PRECISION,
    "receivedAt" TIMESTAMPTZ(3),
    "receivedBy" TEXT,
    "importStatus" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UldAssignment_uldId_fkey" FOREIGN KEY ("uldId") REFERENCES "Uld" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UldAssignment_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "UldAssignment_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Rate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "origin" TEXT NOT NULL DEFAULT '*',
    "destination" TEXT NOT NULL DEFAULT '*',
    "commodityCode" TEXT NOT NULL DEFAULT 'GEN',
    "rateType" TEXT NOT NULL,
    "weightBreakKg" DOUBLE PRECISION,
    "rate" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "carrierCode" TEXT NOT NULL DEFAULT '*',
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ContractRate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "participantId" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "commodityCode" TEXT NOT NULL DEFAULT 'GEN',
    "rateType" TEXT NOT NULL DEFAULT 'Q',
    "weightBreakKg" DOUBLE PRECISION,
    "rate" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContractRate_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Claim" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "awbId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "claimedAmount" DOUBLE PRECISION NOT NULL,
    "settledAmount" DOUBLE PRECISION,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Claim_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "awbId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "station" TEXT NOT NULL,
    "remarks" TEXT,
    "eventTime" TIMESTAMPTZ(3) NOT NULL,
    "fsuMessageId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShipmentEvent_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MessageLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "direction" TEXT NOT NULL,
    "messageType" TEXT NOT NULL,
    "standard" TEXT NOT NULL DEFAULT 'CIMP',
    "channel" TEXT NOT NULL DEFAULT 'SITA',
    "reference" TEXT,
    "awbNumber" TEXT,
    "flightNo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROCESSED',
    "content" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Discrepancy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "awbId" TEXT,
    "flightNo" TEXT,
    "station" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "piecesAffected" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "reportedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Discrepancy_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeliveryOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "doNumber" TEXT NOT NULL,
    "awbId" TEXT NOT NULL,
    "consigneeName" TEXT NOT NULL,
    "consigneeCode" TEXT,
    "piecesReleased" INTEGER NOT NULL,
    "isPartial" BOOLEAN NOT NULL DEFAULT false,
    "chargesCollected" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "warehouseCharges" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "releasedAt" TIMESTAMPTZ(3),
    "releasedBy" TEXT,
    "remarks" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeliveryOrder_awbId_fkey" FOREIGN KEY ("awbId") REFERENCES "Awb" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Notoc" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "flightId" TEXT NOT NULL,
    "document" TEXT NOT NULL,
    "items" INTEGER NOT NULL DEFAULT 0,
    "generatedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notoc_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Manifest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "flightId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'CARGO_MANIFEST',
    "document" TEXT NOT NULL,
    "totalPieces" INTEGER NOT NULL DEFAULT 0,
    "totalWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalUlds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Manifest_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Embargo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "origin" TEXT NOT NULL DEFAULT '*',
    "destination" TEXT NOT NULL DEFAULT '*',
    "commodityCode" TEXT,
    "reason" TEXT NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Allotment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "participantId" TEXT NOT NULL,
    "flightNo" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3) NOT NULL,
    "weightKg" DOUBLE PRECISION NOT NULL,
    "volumeM3" DOUBLE PRECISION NOT NULL,
    "usedWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Allotment_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "NotificationTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "EmailNotification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "templateCode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "awbNumber" TEXT,
    "recipientType" TEXT NOT NULL DEFAULT 'SHIPPER',
    "eventStatus" TEXT,
    "sentAt" TIMESTAMPTZ(3),
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Counter" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "value" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "EditLock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "lockedBy" TEXT NOT NULL,
    "lockedByName" TEXT NOT NULL,
    "station" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "acquiredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeatAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "Setting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "OneRecordObject" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "uri" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "awbNumber" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "PlaciSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "program" TEXT NOT NULL,
    "awbNumber" TEXT NOT NULL,
    "houseAwbNumber" TEXT,
    "flightNo" TEXT,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "riskLevel" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "elements" TEXT NOT NULL DEFAULT '{}',
    "missingElements" TEXT NOT NULL DEFAULT '[]',
    "response" TEXT,
    "lodgedAt" TIMESTAMPTZ(3),
    "decidedAt" TIMESTAMPTZ(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "CassFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "period" TEXT NOT NULL,
    "airlineCode" TEXT NOT NULL,
    "direction" TEXT NOT NULL DEFAULT 'OUT',
    "awbCount" INTEGER NOT NULL,
    "totalWeightKg" DOUBLE PRECISION NOT NULL,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "fileContent" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "NonCassInvoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNo" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "awbCount" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "dueDate" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NonCassInvoice_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "IchSettlement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "period" TEXT NOT NULL,
    "counterpartyCode" TEXT NOT NULL,
    "billedToThem" DOUBLE PRECISION NOT NULL,
    "owedByUs" DOUBLE PRECISION NOT NULL,
    "netAmount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "invoicesCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "settlementDate" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "GeneralInvoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNo" TEXT NOT NULL,
    "station" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "invoiceType" TEXT NOT NULL DEFAULT 'GEN',
    "invoiceDate" TIMESTAMPTZ(3) NOT NULL,
    "dueDate" TIMESTAMPTZ(3) NOT NULL,
    "participantId" TEXT,
    "awbNumber" TEXT,
    "customerRef" TEXT,
    "invoiceTo" TEXT,
    "excludeTax" BOOLEAN NOT NULL DEFAULT false,
    "taxPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "office" TEXT,
    "remarks" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "paidAt" TIMESTAMPTZ(3),
    "deliveryOrderId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GeneralInvoice_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "GeneralInvoiceLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceId" TEXT NOT NULL,
    "product" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "shc" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "unitPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "amount" DOUBLE PRECISION NOT NULL,
    "calcSign" TEXT NOT NULL DEFAULT '+',
    "taxPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "seq" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "GeneralInvoiceLine_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "GeneralInvoice" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DutyCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'SCREEN',
    "clientTag" TEXT,
    "superOnly" BOOLEAN NOT NULL DEFAULT false,
    "remarks" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CORE',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "GroupDutyMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "groupCode" TEXT NOT NULL,
    "memberCode" TEXT NOT NULL,
    "permit" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "UserDuty" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "permit" INTEGER NOT NULL DEFAULT 0,
    "grantedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserDuty_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UserPreference" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "pageKey" TEXT NOT NULL,
    "prefs" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "PagePresence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "pageKey" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "station" TEXT NOT NULL DEFAULT '-',
    "recordRef" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "PageVisit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "station" TEXT NOT NULL DEFAULT '-',
    "pageKey" TEXT NOT NULL,
    "pageTitle" TEXT NOT NULL,
    "recordRef" TEXT,
    "enteredAt" TIMESTAMPTZ(3) NOT NULL,
    "leftAt" TIMESTAMPTZ(3),
    "durationMs" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "UpuDispatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dispatchNo" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'A',
    "mailClass" TEXT NOT NULL DEFAULT 'LETTER',
    "originOe" TEXT NOT NULL,
    "destOe" TEXT NOT NULL,
    "originPost" TEXT NOT NULL DEFAULT '',
    "destPost" TEXT NOT NULL DEFAULT '',
    "flightId" TEXT,
    "flightNo" TEXT,
    "dispatchDate" TIMESTAMPTZ(3) NOT NULL,
    "sealNo" TEXT,
    "bagCount" INTEGER NOT NULL DEFAULT 1,
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "totalWeightKg" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cn38Number" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "remarks" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "UpuDispatch_flightId_fkey" FOREIGN KEY ("flightId") REFERENCES "Flight" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UpuMailItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dispatchId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "mailClass" TEXT NOT NULL DEFAULT 'LETTER',
    "category" TEXT NOT NULL DEFAULT 'A',
    "weightG" INTEGER NOT NULL DEFAULT 0,
    "dimsCm" TEXT,
    "addressee" TEXT NOT NULL DEFAULT '',
    "senderName" TEXT NOT NULL DEFAULT '',
    "senderAddress" TEXT NOT NULL DEFAULT '',
    "contentsDescription" TEXT NOT NULL DEFAULT '',
    "declaredValueSdr" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cn22Url" BOOLEAN NOT NULL DEFAULT false,
    "cn23Form" BOOLEAN NOT NULL DEFAULT false,
    "dutyPaid" BOOLEAN NOT NULL DEFAULT false,
    "insured" BOOLEAN NOT NULL DEFAULT false,
    "isProhibited" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "eventLog" TEXT,
    "remarks" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "UpuMailItem_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "UpuDispatch" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Airport_iata_key" ON "Airport"("iata");

-- CreateIndex
CREATE UNIQUE INDEX "Zone_code_key" ON "Zone"("code");

-- CreateIndex
CREATE UNIQUE INDEX "EdiAddress_code_key" ON "EdiAddress"("code");

-- CreateIndex
CREATE INDEX "RoutingRule_messageType_scope_scopeValue_idx" ON "RoutingRule"("messageType", "scope", "scopeValue");

-- CreateIndex
CREATE INDEX "RoutingRule_addressId_idx" ON "RoutingRule"("addressId");

-- CreateIndex
CREATE UNIQUE INDEX "AircraftType_code_key" ON "AircraftType"("code");

-- CreateIndex
CREATE INDEX "AircraftProfile_code_idx" ON "AircraftProfile"("code");

-- CreateIndex
CREATE INDEX "AircraftProfilePosition_profileId_idx" ON "AircraftProfilePosition"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "Participant_code_key" ON "Participant"("code");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "UserStation_station_idx" ON "UserStation"("station");

-- CreateIndex
CREATE UNIQUE INDEX "UserStation_userId_station_key" ON "UserStation"("userId", "station");

-- CreateIndex
CREATE UNIQUE INDEX "Schedule_flightNo_validFrom_rotation_legNo_key" ON "Schedule"("flightNo", "validFrom", "rotation", "legNo");

-- CreateIndex
CREATE UNIQUE INDEX "Flight_flightNo_std_key" ON "Flight"("flightNo", "std");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_reference_key" ON "Booking"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_awbId_key" ON "Booking"("awbId");

-- CreateIndex
CREATE UNIQUE INDEX "Awb_number_key" ON "Awb"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Cca_ccaNumber_key" ON "Cca"("ccaNumber");

-- CreateIndex
CREATE UNIQUE INDEX "HouseAwb_number_key" ON "HouseAwb"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Uld_code_key" ON "Uld"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Claim_reference_key" ON "Claim"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Discrepancy_reference_key" ON "Discrepancy"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryOrder_doNumber_key" ON "DeliveryOrder"("doNumber");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationTemplate_code_key" ON "NotificationTemplate"("code");

-- CreateIndex
CREATE INDEX "EmailNotification_awbNumber_idx" ON "EmailNotification"("awbNumber");

-- CreateIndex
CREATE INDEX "EmailNotification_status_createdAt_idx" ON "EmailNotification"("status", "createdAt");

-- CreateIndex
CREATE INDEX "EditLock_expiresAt_idx" ON "EditLock"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "EditLock_entityType_entityId_key" ON "EditLock"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "Setting_key_key" ON "Setting"("key");

-- CreateIndex
CREATE UNIQUE INDEX "OneRecordObject_uri_key" ON "OneRecordObject"("uri");

-- CreateIndex
CREATE UNIQUE INDEX "CassFile_period_airlineCode_direction_key" ON "CassFile"("period", "airlineCode", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "NonCassInvoice_invoiceNo_key" ON "NonCassInvoice"("invoiceNo");

-- CreateIndex
CREATE UNIQUE INDEX "IchSettlement_period_counterpartyCode_key" ON "IchSettlement"("period", "counterpartyCode");

-- CreateIndex
CREATE UNIQUE INDEX "GeneralInvoice_invoiceNo_key" ON "GeneralInvoice"("invoiceNo");

-- CreateIndex
CREATE INDEX "GeneralInvoice_awbNumber_idx" ON "GeneralInvoice"("awbNumber");

-- CreateIndex
CREATE INDEX "GeneralInvoice_participantId_idx" ON "GeneralInvoice"("participantId");

-- CreateIndex
CREATE INDEX "GeneralInvoiceLine_invoiceId_idx" ON "GeneralInvoiceLine"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "DutyCode_code_key" ON "DutyCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "GroupDutyMember_groupCode_memberCode_key" ON "GroupDutyMember"("groupCode", "memberCode");

-- CreateIndex
CREATE INDEX "UserDuty_code_idx" ON "UserDuty"("code");

-- CreateIndex
CREATE UNIQUE INDEX "UserDuty_userId_code_key" ON "UserDuty"("userId", "code");

-- CreateIndex
CREATE INDEX "UserPreference_username_idx" ON "UserPreference"("username");

-- CreateIndex
CREATE UNIQUE INDEX "UserPreference_username_pageKey_key" ON "UserPreference"("username", "pageKey");

-- CreateIndex
CREATE INDEX "PagePresence_pageKey_updatedAt_idx" ON "PagePresence"("pageKey", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PagePresence_username_pageKey_key" ON "PagePresence"("username", "pageKey");

-- CreateIndex
CREATE INDEX "PageVisit_username_enteredAt_idx" ON "PageVisit"("username", "enteredAt");

-- CreateIndex
CREATE INDEX "PageVisit_pageKey_enteredAt_idx" ON "PageVisit"("pageKey", "enteredAt");

-- CreateIndex
CREATE UNIQUE INDEX "UpuDispatch_dispatchNo_key" ON "UpuDispatch"("dispatchNo");

-- CreateIndex
CREATE INDEX "UpuDispatch_status_idx" ON "UpuDispatch"("status");

-- CreateIndex
CREATE INDEX "UpuDispatch_dispatchDate_idx" ON "UpuDispatch"("dispatchDate");

-- CreateIndex
CREATE INDEX "UpuMailItem_itemId_idx" ON "UpuMailItem"("itemId");

-- CreateIndex
CREATE INDEX "UpuMailItem_status_idx" ON "UpuMailItem"("status");

-- CreateIndex
CREATE UNIQUE INDEX "UpuMailItem_dispatchId_itemId_key" ON "UpuMailItem"("dispatchId", "itemId");

