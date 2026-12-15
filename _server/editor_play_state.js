// 所有读写都通过试玩窗口传入的 core，避免触碰编辑器的初始勇士和项目数据。
window.workshopPlayState = (function () {
    'use strict';

    const own = (obj, key) => obj != null && typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
    const attributes = {
        hp: '生命', atk: '攻击', def: '防御', mdef: '护盾', money: '金币', exp: '经验',
        lv: '等级', mana: '魔力', hpmax: '生命上限', manamax: '魔力上限', point: '加点', steps: '步数'
    };
    const effects = {poison: '中毒', weak: '衰弱', curse: '诅咒'};

    function ready(core) {
        const s = core?.status;
        return !!(s?.played && s.hero && s.floorId && s.thisMap && !s.gameOver &&
            !s.lockControl && !s.event?.id && !s.preview?.enabled && !s.replay?.animate &&
            !s.replay?.replaying && !core.isMoving() && !core.hasAsync?.());
    }

    function checkReady(core) {
        if (!ready(core)) throw Error('请在试玩中停下勇士，等当前事件结束后再修改');
    }

    function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
        if (typeof value === 'string' && value.trim()) value = Number(value);
        if (!Number.isSafeInteger(value) || value < min || value > max) {
            if (max === Number.MAX_SAFE_INTEGER) throw Error('请输入不小于 ' + min + ' 的安全整数');
            throw Error('请输入 ' + min + '～' + max + ' 之间的整数');
        }
        return value;
    }

    // 护盾等属性可由游戏重命名。保留增幅前的原值用于编辑，避免把百分比加成重复算入。
    function minimum(id) {
        if (id === 'hp') return 1;
        if (id === 'hpmax' || id === 'manamax') return -1;
        return 0;
    }

    function isStat(hero, id) {
        return own(attributes, id) && (typeof hero[id] === 'number' || hero[id] === null);
    }

    function stats(core) {
        const hero = core?.status?.hero;
        if (!hero) return [];
        // 剧本算出 NaN 时引擎复制后可能变成 null，保留该栏位以便发现问题并在本局修正。
        return Object.keys(attributes).filter(id => isStat(hero, id)).map(id => {
            const label = core.getStatusLabel?.(id);
            return {id, label: label && label !== id ? label : attributes[id], value: hero[id],
                effective: core.getRealStatus?.(id) ?? hero[id], min: minimum(id)};
        });
    }

    function setStat(core, id, value) {
        checkReady(core);
        if (!isStat(core.status.hero, id)) throw Error('该属性不可修改');
        core.setStatus(id, integer(value, minimum(id)));
        core.updateStatusBar();
    }

    function supportedItem(core, id) {
        const catalog = core?.material?.items;
        if (!own(catalog, id) || id in Object.prototype || id === 'prototype') return false;
        const cls = catalog[id]?.cls;
        return cls === 'items' || (['tools', 'constants', 'equips'].includes(cls) && own(core.status.hero.items, cls));
    }

    function items(core) {
        const hero = core?.status?.hero;
        if (!hero?.items) return [];
        const equipped = new Set([...(hero.equipment || []), hero.flags?.nowWeapon, hero.flags?.nowShield]);
        const catalog = core.material.items;
        return Object.keys(catalog).filter(id => supportedItem(core, id)).map(id => ({
            id, name: catalog[id].name || id, cls: catalog[id].cls,
            count: core.itemCount(id), equipped: equipped.has(id)
        }));
    }

    function setItem(core, id, count) {
        checkReady(core);
        if (!supportedItem(core, id)) throw Error('未找到可调试的道具');
        const cls = core.material.items[id].cls;
        // 两个 API 都会刷新状态栏和显伤。拾取效果走游戏脚本，不触发地图上的移除图块逻辑。
        if (cls === 'items') core.getItemEffect(id, integer(count, 1, 100));
        else core.setItem(id, integer(count, 0, cls === 'constants' ? 1 : undefined));
    }

    function debuffs(core) {
        if (!core?.status?.hero || !core.triggerDebuff) return [];
        return Object.entries(effects).map(([id, label]) => ({id, label, value: core.hasFlag(id)}));
    }

    function setDebuff(core, id, enabled) {
        checkReady(core);
        if (!own(effects, id) || typeof enabled !== 'boolean' || !core.triggerDebuff) throw Error('不支持的异常状态');
        // 衰弱可能扣固定攻防，也可能扣百分比，必须由项目自己的逻辑处理。
        if (core.hasFlag(id) === enabled) return;
        core.triggerDebuff(enabled ? 'get' : 'remove', id);
        core.updateStatusBar();
    }

    // 只开放普通变量。事件临时参数、独立开关、引擎缓存、装备栏和毒衰咒均有自己的维护逻辑。
    const reserved = new Set(['prototype', 'debug', 'hard', 'type', 'keycode', 'timeout', 'input',
        'x', 'y', 'px', 'py', 'hideStatusBar', 'showToolbox', 'globalAttribute', 'globalFlags',
        'textAttribute', 'enemyInfo', 'enemyOnPoint', 'equipInfo', 'saveEquips', 'nowWeapon', 'nowShield']);
    const scalar = value => typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
    function writableFlag(data, id) {
        return typeof id === 'string' && /^[\p{L}\p{N}_]+$/u.test(id) && !/^(__|arg\d*$)/.test(id) &&
            !(id in Object.prototype) && !reserved.has(id) && !own(effects, id) &&
            (!own(data, id) || scalar(data[id]));
    }

    function flags(core) {
        const data = core?.status?.hero?.flags || {};
        return Object.keys(data).filter(id => writableFlag(data, id)).map(id => ({id, value: data[id]}));
    }

    function setFlag(core, id, value) {
        checkReady(core);
        if (!writableFlag(core.status.hero.flags, id)) throw Error('变量名无效或为受保护的变量');
        if (!scalar(value)) throw Error('仅支持数字、布尔值或文本');
        core.setFlag(id, value);
        core.updateStatusBar();
    }

    function removeFlag(core, id) {
        checkReady(core);
        const data = core.status.hero.flags;
        if (!writableFlag(data, id) || !own(data, id)) throw Error('变量不存在或受保护');
        core.removeFlag(id);
        core.updateStatusBar();
    }

    return {ready, stats, items, debuffs, flags, setStat, setItem, setDebuff, setFlag, removeFlag};
})();
