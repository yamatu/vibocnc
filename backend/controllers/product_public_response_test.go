package controllers

import (
	"encoding/json"
	"fanuc-backend/models"
	"testing"
)

func TestPublicProductHidesCost(t *testing.T) {
	cost := 123.45
	product := models.Product{CostPrice: &cost}
	for _, public := range []bool{true, false} {
		body, err := json.Marshal(convertToProductResponse(product, public))
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]interface{}
		if err := json.Unmarshal(body, &fields); err != nil {
			t.Fatal(err)
		}
		_, exists := fields["cost_price"]
		if exists == public {
			t.Fatalf("unexpected cost visibility for public=%v", public)
		}
	}
}
