package handlers

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"

	"fanuc-backend/models"
	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestContactIdempotentReplay(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	sqlDB.SetMaxOpenConns(1)
	defer sqlDB.Close()
	if err := db.AutoMigrate(&models.ContactMessage{}); err != nil {
		t.Fatal(err)
	}
	message := models.ContactMessage{Name: "Regression", Email: "regression@example.invalid", Subject: "Replay test", Message: "Test only"}
	payload, _ := json.Marshal(message)
	digest := fmt.Sprintf("%x", sha256.Sum256(append([]byte("regression-key\n"), payload...)))
	message.IdempotencyKey = &digest
	if err := db.Create(&message).Error; err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/contact", NewContactHandler(db).SubmitContact)
	for attempt := 0; attempt < 2; attempt++ {
		request := httptest.NewRequest("POST", "/contact", bytes.NewReader(payload))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Idempotency-Key", "regression-key")
		writer := httptest.NewRecorder()
		router.ServeHTTP(writer, request)
		if writer.Code != 200 {
			t.Fatalf("replay returned %d: %s", writer.Code, writer.Body.String())
		}
		var response struct {
			ID uint `json:"id"`
		}
		if err := json.Unmarshal(writer.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if response.ID != message.ID {
			t.Fatal("replay returned a different contact")
		}
	}
	var count int64
	db.Model(&models.ContactMessage{}).Count(&count)
	if count != 1 {
		t.Fatalf("duplicate contact persisted: %d", count)
	}
}
