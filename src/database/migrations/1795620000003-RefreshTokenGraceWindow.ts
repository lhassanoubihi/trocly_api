import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 2 Migration: refresh-token grace window bookkeeping.
 * Adds replaced_by_id / grace_until to refresh_tokens so a just-rotated
 * token replayed within a short window (lost rotation response / concurrent
 * retry) rotates its successor instead of being rejected outright.
 */
export class RefreshTokenGraceWindow1795620000003 implements MigrationInterface {
  name = 'RefreshTokenGraceWindow1795620000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE refresh_tokens
        ADD COLUMN IF NOT EXISTS replaced_by_id uuid,
        ADD COLUMN IF NOT EXISTS grace_until timestamptz;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE refresh_tokens
        DROP COLUMN IF EXISTS grace_until,
        DROP COLUMN IF EXISTS replaced_by_id;
    `);
  }
}
