import { handleSaytaraGameButton } from '../../services/saytaraGamesService.js';
export default {
  name: 'saytara_game',
  async execute(interaction, client, args) {
    await handleSaytaraGameButton(interaction, args);
  }
};
