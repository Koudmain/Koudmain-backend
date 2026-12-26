'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `UPDATE publication SET status = 'Ouverte' WHERE status IS NULL`,
        { transaction },
      );

      await queryInterface.changeColumn(
        'publication',
        'status',
        {
          type: Sequelize.STRING(50),
          allowNull: false,
          defaultValue: 'Ouverte',
        },
        { transaction },
      );
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.changeColumn('publication', 'status', {
      type: Sequelize.STRING(50),
      allowNull: true,
      defaultValue: null,
    });
  },
};
