import { RoomVisibilityController } from './RoomVisibilityController.js';
import { getRoomGhostOpacity, shouldExcludeOversizedRoomWall } from './roomVisibilityGuard.mjs';
const prototype = RoomVisibilityController?.prototype;
if (prototype && !prototype.__hciRoomVisibilityGuardInstalled) {
    if (typeof prototype._isEntityInRoom === 'function') {
        const originalIsEntityInRoom = prototype._isEntityInRoom;
        prototype._isEntityInRoom = function (entity, room, identitySet) {
            const meta = this._meta?.(entity) || null;
            if (shouldExcludeOversizedRoomWall(entity, room, meta, identitySet))
                return false;
            return originalIsEntityInRoom.call(this, entity, room, identitySet);
        };
    }
    if (typeof prototype._applyTarget === 'function') {
        const originalApplyTarget = prototype._applyTarget;
        prototype._applyTarget = function (target, base, visible, ghost = false) {
            const result = originalApplyTarget.call(this, target, base, visible, ghost);
            if (ghost && base?.visible !== false && target) {
                try { target.opacity = getRoomGhostOpacity(base?.opacity); } catch (_) {}
            }
            return result;
        };
    }
    Object.defineProperty(prototype, '__hciRoomVisibilityGuardInstalled', { value: true, configurable: false });
}
