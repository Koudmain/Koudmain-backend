'use strict';

const NAIVE_COLUMNS = {
  application: ['created_at'],
  company: ['created_at'],
  contract: ['signed_at'],
  conversation: ['updated_at'],
  document: ['created_at'],
  invoice: ['created_at'],
  message: ['created_at'],
  message_status: ['read_at'],
  mission: ['contract_signed_at'],
  publication: ['created_at', 'ending_date', 'starting_date', 'updated_at'],
  refresh_session: ['created_at', 'expires_at', 'revoked_at'],
  review: ['created_at'],
  user: ['created_at'],
  wallet: ['updated_at'],
  wallet_transaction: ['created_at'],
};

const alter = (queryInterface, type) =>
  queryInterface.sequelize.transaction(async (transaction) => {
    for (const [table, columns] of Object.entries(NAIVE_COLUMNS)) {
      const clauses = columns.map(
        (column) => `ALTER COLUMN "${column}" TYPE ${type} USING "${column}" AT TIME ZONE 'UTC'`,
      );
      await queryInterface.sequelize.query(`ALTER TABLE "${table}" ${clauses.join(', ')};`, {
        transaction,
      });
    }
  });

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  up: (queryInterface) => alter(queryInterface, 'timestamptz'),
  down: (queryInterface) => alter(queryInterface, 'timestamp'),
};
