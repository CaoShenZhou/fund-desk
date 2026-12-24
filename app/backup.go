package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"
)

func backupTag(f holdingsFile) string {
	h := sha256.New()
	_ = json.NewEncoder(h).Encode(f)
	return fmt.Sprintf(`"%x"`, h.Sum(nil))
}

func (app *dashboardHandler) getBackup(w http.ResponseWriter) {
	f, err := app.store.snapshot()
	if err != nil {
		sendStorageError(w, err)
		return
	}
	w.Header().Set("ETag", backupTag(f))
	sendJSON(w, http.StatusOK, f)
}

func (app *dashboardHandler) putBackup(w http.ResponseWriter, r *http.Request) {
	var backup holdingsFile
	if !readJSON(w, r, maxHoldingsBytes, &backup) {
		return
	}
	if backup.Version != 2 {
		sendError(w, http.StatusUnprocessableEntity, "请选择新版的全部账户 JSON 备份")
		return
	}
	if err := backup.normalize(); err != nil {
		sendStorageError(w, err)
		return
	}
	if !app.overviewRefresh.TryLock() {
		sendError(w, http.StatusConflict, "正在刷新全部净值，请稍后再导入")
		return
	}
	defer app.overviewRefresh.Unlock()

	expected := r.Header.Get("If-Match")
	conflict := errors.New("账户数据已更新，请核对后重新导入")
	err := app.store.update(func(current *holdingsFile) (bool, error) {
		if expected != backupTag(*current) {
			return false, conflict
		}
		// Revisions are local. Invalidate pending edits in other tabs, including
		// edits to an account removed and later restored by another import.
		var highest int64
		for _, account := range current.Accounts {
			highest = max(highest, *account.Portfolio.Revision)
		}
		if highest == maxRevision {
			return false, inputError("保存版本号已达到上限")
		}
		for i := range backup.Accounts {
			revision := highest + 1
			backup.Accounts[i].Portfolio.Revision = &revision
		}
		*current = backup
		return true, nil
	})
	if errors.Is(err, conflict) {
		sendError(w, http.StatusPreconditionFailed, conflict.Error())
		return
	}
	if err != nil {
		sendStorageError(w, err)
		return
	}
	sendJSON(w, http.StatusOK, summarizeHoldings(backup, time.Now().In(chinaTime).Format(time.DateOnly)))
}
