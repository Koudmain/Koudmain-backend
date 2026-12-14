'use strict';

const TABLES_WITHOUT_UPDATED_AT = [
  'address',
  'application',
  'company',
  'company_document',
  'company_member',
  'contract',
  'conversation_settings',
  'invoice',
  'message_status',
  'mission',
  'payment_report',
  'skill',
  'skill_category',
  'user',
  'wallet_transaction',
  'worker_document',
  'worker_profile',
  'worker_verification',
];

const TABLES_WITH_UPDATED_AT = [
  { table: 'conversation', hadDefault: false },
  { table: 'publication', hadDefault: true },
  { table: 'wallet', hadDefault: false },
];

const TABLES_WITH_UPDATED_BY = [
  'address',
  'company',
  'company_document',
  'company_member',
  'contract',
  'conversation',
  'invoice',
  'mission',
  'publication',
  'skill',
  'skill_category',
  'user',
  'wallet',
  'wallet_transaction',
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const query = (sql) => queryInterface.sequelize.query(sql, { transaction });

      for (const table of TABLES_WITHOUT_UPDATED_AT) {
        await queryInterface.addColumn(
          table,
          'updated_at',
          {
            type: Sequelize.DATE,
            allowNull: false,
            defaultValue: Sequelize.fn('now'),
          },
          { transaction },
        );
        await query(`UPDATE "${table}" SET "updated_at" = "created_at";`);
      }

      for (const { table } of TABLES_WITH_UPDATED_AT) {
        await query(`ALTER TABLE "${table}" ALTER COLUMN "updated_at" SET DEFAULT now();`);
        await query(
          `UPDATE "${table}" SET "updated_at" = COALESCE("created_at", now()) WHERE "updated_at" IS NULL;`,
        );
        await query(`ALTER TABLE "${table}" ALTER COLUMN "updated_at" SET NOT NULL;`);
      }

      for (const table of TABLES_WITH_UPDATED_BY) {
        await queryInterface.addColumn(
          table,
          'updated_by',
          {
            type: Sequelize.INTEGER,
            allowNull: true,
            references: { model: 'user', key: 'id' },
            onUpdate: 'CASCADE',
            onDelete: 'SET NULL',
          },
          { transaction },
        );
        await query(`UPDATE "${table}" SET "updated_by" = "created_by";`);
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const query = (sql) => queryInterface.sequelize.query(sql, { transaction });

      for (const table of TABLES_WITH_UPDATED_BY) {
        await queryInterface.removeColumn(table, 'updated_by', { transaction });
      }

      for (const { table, hadDefault } of TABLES_WITH_UPDATED_AT) {
        await query(`ALTER TABLE "${table}" ALTER COLUMN "updated_at" DROP NOT NULL;`);
        if (!hadDefault) {
          await query(`ALTER TABLE "${table}" ALTER COLUMN "updated_at" DROP DEFAULT;`);
        }
      }

      for (const table of TABLES_WITHOUT_UPDATED_AT) {
        await queryInterface.removeColumn(table, 'updated_at', { transaction });
      }
    });
  },
};
