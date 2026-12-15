String.prototype.clr = function(hexColor) { return `<font color='#${hexColor}'>${this}</font>` ;};

module.exports = function CmdChannel(mod) {

	const channels = {'2': 1, '3': 1, '5': 3, '13': 8, '7001': 7, '7002': 3, '7003': 5, '7004': 4, '7005': 10, '7011': 7, '7012': 5, '7013': 1, '7014': 5, '7015': 7, '7021': 3, '7022': 3, '7023': 4, '7031': 3, '8001': 1};

	// The channel count differs per area (Exodor has 3, others more, and busy areas get more), so it comes from the server's own
	// channel list (S_LIST_CHANNEL), asked for with C_LIST_CHANNEL like the mini-map channel button does.
	const LIST_MAX_AGE = 60000,
		LIST_WAIT_MS = 2000;

	let hooks = [],
		sCurrentChannel = null,
		skip = false,
		sSpawnMe = null,
		lastMove = null,
		cOne = -1,
		cTwo = -1,
		channelLists = new Map(),
		listWaiters = [],
		listTimer = null,
		listSwallow = 0,
		clientListAsks = 0;

	mod.game.on('enter_game', () => {
		if (!mod.manager.isInstalled('quick-load'))
			load();
	});

	mod.game.on('leave_game', () => {
		unload();
		sCurrentChannel = null;
		skip = false;
		sSpawnMe = null;
		lastMove = null;
		channelLists.clear();
		listWaiters = [];
		listSwallow = 0;
		clientListAsks = 0;
		if (listTimer) mod.clearTimeout(listTimer);
		listTimer = null;
	});

	mod.command.add(['c', 'ch', 'channel', 'ㅊ'], (a, co, ct) => {
		if (!sCurrentChannel) {
			msg('Channel not known yet: try again after the next loading screen.'.clr('FF0000'));
			return;
		}
		let c = sCurrentChannel.channel;
		if (mod.game.me.inBattleground || mod.game.me.inCombat || sCurrentChannel.type !== 1)
			msg(`${mod.game.me.inBattleground ? 'You are in a battleground' : mod.game.me.inCombat ? 'You are in combat' : 'You are restricted from switching channels'}.`.clr('FF0000'));
		else
			withChannelList(list => switchChannel(list, c, a, co, ct));
	});

	function switchChannel(list, c, a, co, ct) {
		let m = list.length,
			max = list[list.length - 1],
			t = null;
		if (m <= 1) {
			msg('There is only one channel.'.clr('FF0000'));
			return;
		}
		if (!list.includes(c)) {
			msg('You are in an instance.'.clr('FF0000'));
			return;
		}
		switch (a ? a.toLowerCase() : a) {
			case undefined:
			case 'n':
			case 'next':
				t = list[(list.indexOf(c) + 1) % m];
				break;
			case 'b':
			case 'back':
				t = list[(list.indexOf(c) - 1 + m) % m];
				break;
			case 's':
			case 'set': {
				const one = toChannel(co),
					two = toChannel(ct);
				if (one && two && one !== two && list.includes(one) && list.includes(two)) {
					cOne = one;
					cTwo = two;
					msg(`C1 = ${cOne}, C2 = ${cTwo}`.clr('00FF33'));
				} else {
					msg(`Invalid arguments. Type: c s ChannelOne ChannelTwo (this area has channels ${list.join(', ')}).`.clr('FF0000'));
				}
				return;
			}
			case 't':
			case 'toggle':
				if (cOne < 1 || cTwo < 1) {
					msg('No channels set. Type: c s ChannelOne ChannelTwo'.clr('FF0000'));
					return;
				}
				t = (c === cOne) ? cTwo : cOne;
				break;
			default: {
				const n = toChannel(a);
				if (n === null || n > max || n === c) {
					msg(`${n === null ? a + ' is an invalid parameter' : n > max ? a + ' exceeds the maximum number of channels (' + max + ')' : 'You are already on this channel'}.`.clr('FF0000'));
					return;
				}
				t = n;
			}
		}
		if (t && list.includes(t)) {
			mod.send('C_SELECT_CHANNEL', 1, {
				unk: 1,
				zone: mod.game.me.zone,
				channel: (t - 1)
			});
			msg(`Switching to channel ${t} of ${m}.`.clr('00FF33'));
		} else {
			msg(`${t} is an invalid channel. Type: c s ChannelOne ChannelTwo to set proper channels'`.clr('FF0000'));
		}
	}

	// A channel number typed by the user; "0" still means channel 10.
	function toChannel(v) {
		if (v === undefined || v === null || String(v).trim() === '') return null;
		const n = Number(v);
		if (!Number.isInteger(n) || n < 0) return null;
		return n === 0 ? 10 : n;
	}

	// Calls back with this area's channel numbers (1, 2, 3, ...), asking the server when not known (or old).
	function withChannelList(cb) {
		const zone = mod.game.me.zone,
			known = channelLists.get(zone);
		if (known && Date.now() - known.at < LIST_MAX_AGE && known.numbers.includes(sCurrentChannel.channel)) {
			cb(known.numbers);
			return;
		}
		listWaiters.push({ zone, cb });
		if (listTimer) return;
		listTimer = mod.setTimeout(() => {
			listTimer = null;
			listWaiters = [];
			msg('The server did not send the channel list. Open the channel list on the mini-map once, then try again.'.clr('FF0000'));
		}, LIST_WAIT_MS);
		listSwallow++;
		mod.send('C_LIST_CHANNEL', 1, { unk: 1, zone });
	}

	// S_LIST_CHANNEL counts channels from 0 (like C_SELECT_CHANNEL); this mod counts from 1 (like S_CURRENT_CHANNEL).
	function channelNumbers(channels) {
		const raw = (channels || []).map(e => e.channel).filter(n => Number.isInteger(n));
		const base = raw.includes(0) ? 1 : 0;
		return [...new Set(raw.map(n => n + base))].sort((x, y) => x - y);
	}

	mod.hook('S_CURRENT_CHANNEL', 2, ({channel, type}) => { sCurrentChannel = {channel: channel, type: type}; });

	// The game's own channel list requests (mini-map): their answers go to the game as usual.
	mod.hook('C_LIST_CHANNEL', 1, () => { clientListAsks++; });

	mod.hook('S_LIST_CHANNEL', 1, (event) => {
		const numbers = channelNumbers(event.channels);
		channelLists.set(event.zone, { numbers, at: Date.now() });
		const waiting = listWaiters.filter(w => w.zone === event.zone);
		if (waiting.length) {
			listWaiters = listWaiters.filter(w => w.zone !== event.zone);
			if (!listWaiters.length && listTimer) {
				mod.clearTimeout(listTimer);
				listTimer = null;
			}
			waiting.forEach(w => w.cb(numbers));
		}
		if (clientListAsks > 0) {
			clientListAsks--;
			return;
		}
		// Our own request: the game did not ask, so it does not get a channel list window.
		if (listSwallow > 0) {
			listSwallow--;
			return false;
		}
	});

	function hook() { hooks.push(mod.hook(...arguments)); }

	function load() {
		if (!hooks.length) {

			hook('S_PREPARE_SELECT_CHANNEL', 1, () => { skip = true; });

			hook('S_CANCEL_SELECT_CHANNEL', 1, () => { skip = false; });

			hook('S_LOAD_TOPO', 3, {order: 100}, (event) => {
				if(skip)
					return event.quick = true;
				skip = false;
			});

			hook('S_SPAWN_ME', 3, {order: 100}, (event) => {
				if (mod.game.me.onPegasus) return;

				// The landing check below is only for a skipped loading screen (channel switch), not for every spawn.
				sSpawnMe = null;

				if(skip) {
					skip = false;
					sSpawnMe = event;

					// The game gets this S_SPAWN_ME itself; only tell the server we stand at the spawn point.
					mod.send('C_PLAYER_LOCATION', 5, {
						loc: event.loc,
						w: event.w,
						lookDirection: 0,
						dest: event.loc,
						type: 7,
						jumpDistance: 0,
						inShuttle: 0,
						time: clientTime()
					});
				}
			});

			hook('C_PLAYER_LOCATION', 5, (event) => {
				lastMove = { time: event.time, at: Date.now() };
				if(sSpawnMe) {
					if(Math.abs(event.loc.z - sSpawnMe.loc.z) > 100) {
						mod.send('S_INSTANT_MOVE', 3, {
							gameId: mod.game.me.gameId,
							loc: sSpawnMe.loc,
							w: sSpawnMe.w
						});
						sSpawnMe = null;
						return false;
					}
					sSpawnMe = null;
				}
			});
		}
	}

	// The game's move clock (OS uptime in ms, C_PLAYER_LOCATION "time"), from its last move or this PC's uptime.
	function clientTime() {
		if (lastMove) return (lastMove.time + (Date.now() - lastMove.at)) >>> 0;
		return Math.floor(require('os').uptime() * 1000) >>> 0;
	}

	function unload() {
		if (hooks.length) {
			for (let i of hooks)
				mod.unhook(i);
			hooks = [];
		}
	}

	function msg(event) { mod.command.message(event); }

	this.destructor = () => { mod.command.remove(['c', 'ch', 'channel', 'ㅊ']); };
};
