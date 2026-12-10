package controllers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/utils"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type UploadController struct{}

var allowedUploadImageMIMEs = map[string]bool{
	"image/jpeg": true,
	"image/png":  true,
	"image/gif":  true,
	"image/webp": true,
}

func sniffUploadedImageMIME(fh *multipart.FileHeader) (string, error) {
	f, err := fh.Open()
	if err != nil {
		return "", err
	}
	defer f.Close()
	buf := make([]byte, 512)
	n, err := f.Read(buf)
	if err != nil && err != io.EOF {
		return "", err
	}
	return http.DetectContentType(buf[:n]), nil
}

func randomHexSuffix(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

// BatchUploadImages uploads multiple images for a product
func (uc *UploadController) BatchUploadImages(c *gin.Context) {
	productID := c.PostForm("product_id")
	if productID == "" {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Product ID is required",
			Error:   "missing_product_id",
		})
		return
	}

	db := config.GetDB()

	// Check if product exists
	var product models.Product
	if err := db.First(&product, productID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   "database_error",
		})
		return
	}

	// Parse multipart form
	form, err := c.MultipartForm()
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Failed to parse multipart form",
			Error:   "invalid_multipart_form",
		})
		return
	}

	files := form.File["files"]
	if len(files) == 0 {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "No files provided",
			Error:   "no_files",
		})
		return
	}

	uploadPath := config.UploadPath()
	absUploadRoot, err := filepath.Abs(uploadPath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Invalid upload path",
			Error:   "upload_path_error",
		})
		return
	}

	// Ensure upload directory exists
	// #nosec G703 -- uploadPath is server-controlled UPLOAD_PATH configuration.
	if err := os.MkdirAll(absUploadRoot, 0755); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to create upload directory",
			Error:   "upload_dir_error",
		})
		return
	}

	var results []map[string]interface{}
	var successCount, errorCount int

	// Get current image URLs
	var currentURLs []string
	if product.ImageURLs != "" && product.ImageURLs != "[]" {
		if err := json.Unmarshal([]byte(product.ImageURLs), &currentURLs); err != nil {
			currentURLs = []string{}
		}
	}

	safePrefix := strings.Trim(utils.CleanFilename(product.Model), "._-")
	if safePrefix == "" {
		safePrefix = fmt.Sprintf("product_%d", product.ID)
	}
	if len(safePrefix) > 64 {
		safePrefix = safePrefix[:64]
	}

	// Process each file
	for _, file := range files {
		result := map[string]interface{}{
			"filename": file.Filename,
		}

		// Validate extension
		if !utils.ValidateImageExtension(file.Filename) {
			result["error"] = "Invalid file type. Only JPG, JPEG, PNG, GIF, and WebP are allowed"
			results = append(results, result)
			errorCount++
			continue
		}

		// Validate file size
		maxSize := int64(10 * 1024 * 1024) // 10MB
		if file.Size <= 0 || file.Size > maxSize {
			result["error"] = "File size must be between 1B and 10MB"
			results = append(results, result)
			errorCount++
			continue
		}

		// Verify actual file content magic bytes (blocks spoofed HTML/JS/SVG)
		detectedMIME, sniffErr := sniffUploadedImageMIME(file)
		if sniffErr != nil || !allowedUploadImageMIMEs[detectedMIME] {
			result["error"] = "Invalid image content detected"
			results = append(results, result)
			errorCount++
			continue
		}

		cleanOriginalName := utils.CleanFilename(file.Filename)
		ext := strings.ToLower(filepath.Ext(cleanOriginalName))
		newFilename := fmt.Sprintf("%s_%d_%s%s", safePrefix, time.Now().Unix(), randomHexSuffix(4), ext)
		filePath := filepath.Join(absUploadRoot, newFilename)

		// Enforce strict containment inside upload root (blocks path traversal)
		absTarget, absErr := filepath.Abs(filePath)
		rel, relErr := filepath.Rel(absUploadRoot, absTarget)
		if absErr != nil || relErr != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
			result["error"] = "Invalid target filename"
			results = append(results, result)
			errorCount++
			continue
		}

		// Save file
		if err := c.SaveUploadedFile(file, absTarget); err != nil {
			result["error"] = "Failed to save file"
			results = append(results, result)
			errorCount++
			continue
		}

		imageURL := fmt.Sprintf("/uploads/%s", newFilename)
		currentURLs = append(currentURLs, imageURL)

		result["success"] = true
		result["url"] = imageURL
		result["filename"] = newFilename
		results = append(results, result)
		successCount++
	}

	// Update product with new image URLs
	if successCount > 0 {
		imageURLsBytes, err := json.Marshal(currentURLs)
		if err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to serialize image URLs",
				Error:   "serialize_error",
			})
			return
		}

		product.ImageURLs = string(imageURLsBytes)
		if err := db.Save(&product).Error; err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to update product with image URLs",
				Error:   "update_error",
			})
			return
		}
	}

	response := map[string]interface{}{
		"total_files":   len(files),
		"success_count": successCount,
		"error_count":   errorCount,
		"results":       results,
	}

	statusCode := http.StatusOK
	if errorCount > 0 && successCount == 0 {
		statusCode = http.StatusBadRequest
	} else if errorCount > 0 {
		statusCode = http.StatusPartialContent
	}

	c.JSON(statusCode, models.APIResponse{
		Success: successCount > 0,
		Message: fmt.Sprintf("Processed %d files: %d successful, %d errors", len(files), successCount, errorCount),
		Data:    response,
	})
}
