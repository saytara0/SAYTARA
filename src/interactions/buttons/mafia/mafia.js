import { handleMafiaButton } from '../../../services/mafiaGameService.js';

async function execute(interaction, client, args) {
  return handleMafiaButton(interaction, client, args);
}

export default ['mafia_join', 'mafia_start', 'mafia_cancel', 'mafia_night', 'mafia_vote']
  .map(name => ({ name, execute }));
