const http = require('http');
const crypto = require('crypto');
const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
} = require('discord.js');
const mongoose = require('mongoose');

const TOKEN = process.env.DISCORD_TOKEN;
const MONGODB_URI = process.env.MONGODB_URI;

const CLIENT_ID = "1580291879524900996";
const GUILD_ID = "1493971997850603601";
const LICENSE_CHANNEL_ID = "1580290298905624686";
const ADMIN_ROLE_ID = "1580290556356206592";
const OWNER_ROLE_ID = "1580290556356206592";
const PURCHASED_CHANNEL_ID = "1582047839494738082";
const WELCOME_CHANNEL_ID = "1494763844365582376";

const PORT = Number(process.env.PORT) || 10000;

if (!TOKEN) {
  throw new Error('Brak zmiennej środowiskowej DISCORD_TOKEN.');
}
if (!MONGODB_URI) {
  throw new Error('Brak zmiennej środowiskowej MONGODB_URI.');
}

// Lekki serwer HTTP dla Render.com
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot licencyjny działa poprawnie.');
});

server.listen(PORT, () => {
  console.log(`Serwer HTTP działa na porcie ${PORT}`);
});

// Schemat i model licencji w MongoDB
const licenseSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    username: { type: String, required: true },
    product: { type: String, required: true },
    active: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const License = mongoose.model('License', licenseSchema);

// Schemat i model giveaway w MongoDB
const giveawaySchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    messageId: { type: String, required: true },
    hostId: { type: String, required: true },
    name: { type: String, required: true },
    winnersCount: { type: Number, required: true },
    endsAt: { type: Date, required: true },
    ended: { type: Boolean, default: false },
    participants: { type: [String], default: [] },
    winners: { type: [String], default: [] },
  },
  { versionKey: false }
);

const Giveaway = mongoose.model('Giveaway', giveawaySchema);

// Licznik numeru testu aktywności w MongoDB
const activityCounterSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, unique: true },
    count: { type: Number, default: 0 },
  },
  { versionKey: false }
);

const ActivityTestCounter = mongoose.model('ActivityTestCounter', activityCounterSchema);

async function getNextActivityTestNumber(guildId) {
  const updated = await ActivityTestCounter.findOneAndUpdate(
    { guildId },
    { $inc: { count: 1 } },
    { new: true, upsert: true }
  );
  return updated.count;
}

function generateLicenseCode() {
  const part1 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const part2 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const part3 = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `VHUB-${part1}-${part2}-${part3}`;
}

function hasStaffRole(member) {
  if (!member || !member.roles) return false;
  return (
    member.roles.cache.has(ADMIN_ROLE_ID) ||
    member.roles.cache.has(OWNER_ROLE_ID)
  );
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Parsowanie np. "30s", "10m", "2h", "1d" na milisekundy
function parseDurationToMs(input) {
  const trimmed = String(input).trim().toLowerCase();
  const match = trimmed.match(/^(\d+)\s*(s|m|h|d)$/);
  if (!match) return null;

  const value = Number(match[1]);
  const unit = match[2];

  if (!Number.isFinite(value) || value <= 0) return null;

  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };

  const ms = value * multipliers[unit];
  const maxMs = 30 * 24 * 60 * 60 * 1000;
  if (ms > maxMs) return null;

  return ms;
}

function pickRandomWinners(userIds, count) {
  const pool = [...new Set(userIds)];
  const winners = [];

  while (winners.length < count && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(idx, 1)[0]);
  }

  return winners;
}

function buildGiveawayEmbed(giveaway) {
  const endTimestamp = Math.floor(new Date(giveaway.endsAt).getTime() / 1000);

  if (!giveaway.ended) {
    return new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`🎉 GIVEAWAY: ${giveaway.name}`)
      .setDescription('Kliknij przycisk poniżej, aby wziąć udział w losowaniu!')
      .addFields(
        { name: 'Zwycięzcy', value: `${giveaway.winnersCount}`, inline: true },
        { name: 'Zgłoszenia', value: `${giveaway.participants.length}`, inline: true },
        { name: 'Koniec', value: `<t:${endTimestamp}:R> (<t:${endTimestamp}:f>)`, inline: false },
        { name: 'Organizator', value: `<@${giveaway.hostId}>`, inline: true }
      )
      .setTimestamp(new Date(giveaway.endsAt));
  }

  const winnersText =
    giveaway.winners.length > 0
      ? giveaway.winners.map((id) => `<@${id}>`).join(', ')
      : 'Brak uczestników';

  return new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle(`🏁 ZAKOŃCZONY GIVEAWAY: ${giveaway.name}`)
    .setDescription('Losowanie zostało zakończone.')
    .addFields(
      { name: 'Zwycięzcy', value: winnersText, inline: false },
      { name: 'Liczba zgłoszeń', value: `${giveaway.participants.length}`, inline: true },
      { name: 'Zakończono', value: `<t:${endTimestamp}:R>`, inline: true }
    )
    .setTimestamp();
}

function buildGiveawayRow(giveawayId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`giveaway_join:${giveawayId}`)
      .setLabel('🎉 Dołącz')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled)
  );
}

async function finishGiveaway(client, giveawayDoc) {
  const fresh = await Giveaway.findById(giveawayDoc._id);
  if (!fresh || fresh.ended) return;

  fresh.winners = pickRandomWinners(fresh.participants, fresh.winnersCount);
  fresh.ended = true;
  await fresh.save();

  const channel = await client.channels.fetch(fresh.channelId).catch(() => null);
  if (channel && channel.isTextBased()) {
    const msg = await channel.messages.fetch(fresh.messageId).catch(() => null);
    if (msg) {
      await msg
        .edit({
          embeds: [buildGiveawayEmbed(fresh)],
          components: [buildGiveawayRow(fresh._id.toString(), true)],
        })
        .catch(() => null);
    }

    if (fresh.winners.length > 0) {
      const mentions = fresh.winners.map((id) => `<@${id}>`).join(', ');
      await channel
        .send({
          content: `🎉 Gratulacje dla zwycięzców giveaway **${fresh.name}**: ${mentions}!`,
        })
        .catch(() => null);
    } else {
      await channel
        .send({
          content: `ℹ️ Giveaway **${fresh.name}** zakończył się, ale nikt nie wziął udziału.`,
        })
        .catch(() => null);
    }
  }
}

async function checkExpiredGiveaways(client) {
  try {
    const now = new Date();
    const expired = await Giveaway.find({ ended: false, endsAt: { $lte: now } });
    for (const gw of expired) {
      await finishGiveaway(client, gw);
    }
  } catch (err) {
    console.error('Błąd sprawdzania zakończonych giveaway:', err);
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName('generuj')
    .setDescription('Generuje licencję dla gracza i wysyła powiadomienia na kanały')
    .addUserOption((option) =>
      option
        .setName('gracz')
        .setDescription('Gracz, dla którego generujesz licencję')
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('produkt')
        .setDescription('Nazwa produktu lub licencji')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('sprawdz')
    .setDescription('Sprawdza jakie produkty posiada gracz po nicku (bez kodu)')
    .addStringOption((option) =>
      option
        .setName('nick')
        .setDescription('Nick gracza')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('usun')
    .setDescription('Usuwa licencję po kodzie')
    .addStringOption((option) =>
      option
        .setName('kod')
        .setDescription('Kod licencji do usunięcia')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('wiadomosc')
    .setDescription('Wysyła wiadomość jako bot na wybrany kanał')
    .addChannelOption((option) =>
      option
        .setName('kanal')
        .setDescription('Kanał, na którym bot ma napisać wiadomość')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('tresc')
        .setDescription('Treść wiadomości do wysłania')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('testaktywnosci')
    .setDescription('Tworzy ogłoszenie testu aktywności z reakcją')
    .addChannelOption((option) =>
      option
        .setName('kanal')
        .setDescription('Kanał, na którym pojawi się test aktywności')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true)
    )
    .addIntegerOption((option) =>
      option
        .setName('min_reakcji')
        .setDescription('Minimalna liczba reakcji')
        .setMinValue(1)
        .setMaxValue(100000)
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('dopisek')
        .setDescription('Dodatkowy dopisek na dole embeda')
        .setRequired(false)
    )
    .addBooleanOption((option) =>
      option
        .setName('ping_everyone')
        .setDescription('Czy oznaczyć @everyone nad wiadomością (domyślnie tak)')
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Zarządzanie giveaway')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Tworzy nowy giveaway na wybranym kanale')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Kanał, na którym pojawi się giveaway')
            .setRequired(true)
        )
        .addIntegerOption((option) =>
          option
            .setName('winners')
            .setDescription('Liczba zwycięzców')
            .setMinValue(1)
            .setMaxValue(50)
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('Czas trwania, np. 30s, 10m, 2h, 1d')
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('Nazwa / nagroda w giveaway')
            .setRequired(true)
        )
    ),
].map((cmd) => cmd.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
  ],
});

client.on('guildMemberAdd', async (member) => {
  try {
    if (!WELCOME_CHANNEL_ID) return;
    const channel = await member.guild.channels
      .fetch(WELCOME_CHANNEL_ID)
      .catch(() => null);

    if (!channel || !channel.isTextBased()) return;

    const serverName = member.guild.name || 'VertixHub';
    const userNick = member.user.username;

    const welcomeEmbed = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle(`👋 Witaj "${userNick}" na serwerze ${serverName}!`)
      .setDescription(
        `Cieszymy się, że do nas dołączyłeś 🚀\n` +
        `Zanim zaczniesz, zapoznaj się z 📜 regulaminem i trzymaj się zasad.\n` +
        `⚠️ Pamiętaj: brak znajomości regulaminu nie zwalnia z jego przestrzegania.\n\n` +
        `Miłego pobytu i dobrej zabawy! 🎯`
      );

    await channel.send({ embeds: [welcomeEmbed] });
  } catch (err) {
    console.error('Błąd wysyłania wiadomości powitalnej:', err);
  }
});

client.once('clientReady', async (readyClient) => {
  try {
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    const appId = CLIENT_ID || readyClient.user.id;

    await rest.put(Routes.applicationGuildCommands(appId, GUILD_ID), {
      body: commands,
    });

    console.log(`Zalogowano jako ${readyClient.user.tag} i zarejestrowano komendy.`);

    await checkExpiredGiveaways(readyClient);
    setInterval(() => {
      checkExpiredGiveaways(readyClient);
    }, 10 * 1000);
  } catch (err) {
    console.error('Błąd podczas rejestracji komend:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith('giveaway_join:')) {
      const giveawayId = interaction.customId.split(':')[1];
      const gw = await Giveaway.findById(giveawayId);

      if (!gw || gw.ended) {
        await interaction.reply({
          content: 'Ten giveaway już się zakończył.',
          ephemeral: true,
        });
        return;
      }

      if (new Date() >= new Date(gw.endsAt)) {
        await finishGiveaway(client, gw);
        await interaction.reply({
          content: 'Ten giveaway właśnie dobiegł końca.',
          ephemeral: true,
        });
        return;
      }

      const alreadyJoined = gw.participants.includes(interaction.user.id);
      if (alreadyJoined) {
        gw.participants = gw.participants.filter((id) => id !== interaction.user.id);
        await gw.save();

        await interaction.message
          .edit({
            embeds: [buildGiveawayEmbed(gw)],
            components: [buildGiveawayRow(gw._id.toString(), false)],
          })
          .catch(() => null);

        await interaction.reply({
          content: 'Wycofałeś swoje zgłoszenie z giveaway.',
          ephemeral: true,
        });
        return;
      }

      gw.participants.push(interaction.user.id);
      await gw.save();

      await interaction.message
        .edit({
          embeds: [buildGiveawayEmbed(gw)],
          components: [buildGiveawayRow(gw._id.toString(), false)],
        })
        .catch(() => null);

      await interaction.reply({
        content: 'Dołączyłeś do giveaway! Powodzenia.',
        ephemeral: true,
      });
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    if (!hasStaffRole(interaction.member)) {
      await interaction.reply({
        content: 'Nie masz uprawnień do używania tej komendy.',
        ephemeral: true,
      });
      return;
    }

    if (interaction.commandName === 'testaktywnosci') {
      await interaction.deferReply({ ephemeral: true });

      const targetChannel = interaction.options.getChannel('kanal', true);
      const minReactions = interaction.options.getInteger('min_reakcji', true);
      const note = interaction.options.getString('dopisek')?.trim() || '';
      const pingEveryone = interaction.options.getBoolean('ping_everyone') ?? true;

      if (!targetChannel || !targetChannel.isTextBased()) {
        await interaction.editReply({
          content: 'Wybrany kanał musi być kanałem tekstowym.',
        });
        return;
      }

      const testNumber = await getNextActivityTestNumber(interaction.guildId || GUILD_ID);

      let description =
        `**Test stworzony przez:** ${interaction.user}\n` +
        `**Minimalna liczba reakcji:** ${minReactions}`;

      if (note) {
        description += `\n**Dopisek:** ${note}`;
      }

      const activityEmbed = new EmbedBuilder()
        .setColor(0x2b2d31)
        .setTitle(`Test Aktywności #${testNumber}`)
        .setDescription(description);

      const sentMessage = await targetChannel.send({
        content: pingEveryone ? '@everyone' : undefined,
        embeds: [activityEmbed],
        allowedMentions: pingEveryone ? { parse: ['everyone'] } : { parse: [] },
      });

      await sentMessage.react('✅').catch(() => null);

      await interaction.editReply({
        content: `Wysłano **Test Aktywności #${testNumber}** na kanał ${targetChannel}.`,
      });
      return;
    }

    if (interaction.commandName === 'wiadomosc') {
      await interaction.deferReply({ ephemeral: true });

      const targetChannel = interaction.options.getChannel('kanal', true);
      const content = interaction.options.getString('tresc', true);

      if (!targetChannel || !targetChannel.isTextBased()) {
        await interaction.editReply({
          content: 'Wybrany kanał musi być kanałem tekstowym.',
        });
        return;
      }

      await targetChannel.send({ content });

      await interaction.editReply({
        content: `Wysłano wiadomość na kanał ${targetChannel}.`,
      });
      return;
    }

    if (interaction.commandName === 'giveaway') {
      const sub = interaction.options.getSubcommand();

      if (sub === 'create') {
        await interaction.deferReply({ ephemeral: true });

        const targetChannel = interaction.options.getChannel('channel', true);
        const winnersCount = interaction.options.getInteger('winners', true);
        const durationRaw = interaction.options.getString('duration', true);
        const name = interaction.options.getString('name', true).trim();

        if (!targetChannel.isTextBased()) {
          await interaction.editReply({
            content: 'Wybrany kanał musi być kanałem tekstowym.',
          });
          return;
        }

        const durationMs = parseDurationToMs(durationRaw);
        if (!durationMs) {
          await interaction.editReply({
            content: 'Nieprawidłowy format czasu `duration`. Użyj np. `30s`, `15m`, `2h` lub `1d` (maks. 30d).',
          });
          return;
        }

        const endsAt = new Date(Date.now() + durationMs);

        const gw = await Giveaway.create({
          guildId: interaction.guildId || GUILD_ID,
          channelId: targetChannel.id,
          messageId: 'pending',
          hostId: interaction.user.id,
          name,
          winnersCount,
          endsAt,
        });

        const sentMessage = await targetChannel.send({
          embeds: [buildGiveawayEmbed(gw)],
          components: [buildGiveawayRow(gw._id.toString(), false)],
        });

        gw.messageId = sentMessage.id;
        await gw.save();

        await interaction.editReply({
          content: `Utworzono giveaway **${name}** na kanale ${targetChannel}.`,
        });
        return;
      }
    }

    if (interaction.commandName === 'generuj') {
      await interaction.deferReply({ ephemeral: true });

      const targetUser = interaction.options.getUser('gracz', true);
      const product = interaction.options.getString('produkt', true).trim();

      let code = generateLicenseCode();
      while (await License.exists({ code })) {
        code = generateLicenseCode();
      }

      await License.create({
        code,
        userId: targetUser.id,
        username: targetUser.username,
        product,
      });

      if (LICENSE_CHANNEL_ID) {
        const licenseChannel = await client.channels
          .fetch(LICENSE_CHANNEL_ID)
          .catch(() => null);

        if (licenseChannel && licenseChannel.isTextBased()) {
          const adminEmbed = new EmbedBuilder()
            .setColor(0x2b2d31)
            .setTitle('🔑 Wygenerowano nową licencję')
            .addFields(
              { name: 'Gracz', value: `${targetUser} (\`${targetUser.username}\`)`, inline: true },
              { name: 'Produkt', value: product, inline: true },
              { name: 'Kod licencji', value: `||\`${code}\`||`, inline: false }
            )
            .setTimestamp();

          await licenseChannel.send({ embeds: [adminEmbed] });
        }
      }

      if (PURCHASED_CHANNEL_ID) {
        const purchasedChannel = await client.channels
          .fetch(PURCHASED_CHANNEL_ID)
          .catch(() => null);

        if (purchasedChannel && purchasedChannel.isTextBased()) {
          const publicEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('🛒 Nowy zakup!')
            .addFields(
              { name: 'Gracz', value: targetUser.username, inline: true },
              { name: 'Produkt', value: product, inline: true }
            )
            .setTimestamp();

          await purchasedChannel.send({ embeds: [publicEmbed] });
        }
      }

      await interaction.editReply({
        content: `Wygenerowano licencję dla **${targetUser.username}** na produkt **${product}**.`,
      });
      return;
    }

    if (interaction.commandName === 'sprawdz') {
      await interaction.deferReply({ ephemeral: true });

      const nickInput = interaction.options.getString('nick', true).trim();
      const matches = await License.find({
        username: { $regex: new RegExp(`^${escapeRegex(nickInput)}$`, 'i') },
      });

      if (matches.length === 0) {
        await interaction.editReply({
          content: `Nie znaleziono żadnych produktów przypisanych do gracza **${nickInput}**.`,
        });
        return;
      }

      const productsList = matches.map((item) => `• ${item.product}`).join('\n');

      const infoEmbed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle('📦 Produkty gracza')
        .addFields(
          { name: 'Gracz', value: matches[0].username, inline: false },
          { name: 'Posiadane produkty', value: productsList, inline: false }
        );

      await interaction.editReply({ embeds: [infoEmbed] });
      return;
    }

    if (interaction.commandName === 'usun') {
      await interaction.deferReply({ ephemeral: true });
      const code = interaction.options.getString('kod', true).trim().toUpperCase();
      const deleted = await License.findOneAndDelete({ code });

      if (!deleted) {
        await interaction.editReply({ content: `Nie znaleziono licencji o kodzie \`${code}\`.` });
        return;
      }

      await interaction.editReply({
        content: `Usunięto licencję \`${deleted.code}\` przypisaną do **${deleted.username}**.`,
      });
    }
  } catch (err) {
    console.error('Błąd obsługi interakcji:', err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: 'Wystąpił błąd podczas wykonywania akcji.' }).catch(() => null);
    } else {
      await interaction.reply({ content: 'Wystąpił błąd podczas wykonywania akcji.', ephemeral: true }).catch(() => null);
    }
  }
});

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Połączono z MongoDB.');
    await client.login(TOKEN);
  } catch (err) {
    console.error('Błąd uruchomienia bota:', err);
    process.exit(1);
  }
}

start();
