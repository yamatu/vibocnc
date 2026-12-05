package controllers

import (
	"fanuc-backend/models"
	"fanuc-backend/services"
	"strings"
	"testing"
)

func TestListingDescriptionScopePreservesSEO(t *testing.T) {
	record := services.ProductListingRecord{Description: "## Overview", ShortDescription: "Summary", MetaTitle: "Changed", Brand: "Changed"}
	updates := listingUpdatesForMode(nil, models.Product{}, record, "content")
	if len(updates) != 2 || updates["meta_title"] != nil || updates["brand"] != nil {
		t.Fatalf("scope leaked: %+v", updates)
	}
	product := models.Product{AISEOStatus: "optimized", Description: "Old generic copy", TechnicalSpecs: `{"Voltage":"24 V DC"}`}
	if issues := listingIssuesForMode(product, "content"); len(issues) == 0 {
		t.Fatal("optimized SEO hid incomplete description")
	}
	opts := aiListingJobOptions{Mode: "content", Force: true}
	prompt, err := encodeAIListingJobOptions(opts)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := decodeAIListingJobOptions(prompt)
	if err != nil || decoded.Mode != "content" || !decoded.Force {
		t.Fatalf("options lost: %+v %v", decoded, err)
	}
	seo := listingIssuesForMode(models.Product{}, "seo")
	for _, issue := range seo {
		if strings.Contains(issue.Code, "description_parameters") {
			t.Fatal("SEO scope contains description checks")
		}
	}
}

func TestAutomaticDescriptionRewriteWithoutParameters(t *testing.T) {
	product := models.Product{Brand: "SICK", Model: "ZLM1-C1111A10", Name: "SICK ZLM1-C1111A10", AISEOStatus: "optimized"}
	product.Description = services.BuildAutomaticProductDescription("## Product overview\n\nSICK ZLM1-C1111A10 is identified by the exact catalogue reference shown on this page.\n\n## Selection considerations\n\nMatch the complete identifier with your existing equipment documentation. Check the required electrical ratings, connections and installation requirements using documentation for the exact unit. Confirm any revision requirements before selecting a replacement.", product)
	product.ShortDescription = "SICK ZLM1-C1111A10, identified by its exact catalogue reference for selection against your equipment documentation."
	if issues := listingDescriptionOutputIssues(product, true); len(issues) == 0 {
		t.Fatal("generic identifier-only template passed description quality")
	}
	if issues := listingDescriptionOutputIssues(product, false); len(issues) == 0 {
		t.Fatal("existing reviewed mode lost missing-parameter check")
	}
	updates := listingUpdatesForMode(nil, product, services.ProductListingRecord{Description: product.Description, ShortDescription: product.ShortDescription, MetaTitle: "changed"}, "auto_content")
	if len(updates) != 2 || updates["meta_title"] != nil {
		t.Fatalf("automatic scope leaked: %+v", updates)
	}
	prompt, err := encodeAIListingJobOptions(aiListingJobOptions{Mode: "auto_content", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	options, err := decodeAIListingJobOptions(prompt)
	if err != nil || options.Mode != "auto_content" || !options.Force {
		t.Fatalf("lost automatic mode: %+v %v", options, err)
	}
}

func TestAutomaticDescriptionUsesSourcedParameters(t *testing.T) {
	product := models.Product{Model: "ABC-123", TechnicalSpecs: `{"Supply voltage":"24 V DC"}`}
	evidence := []services.ProductWebEvidence{{Title: "ABC-123 technical data", URL: "https://example.com/ABC-123", SourceType: "manufacturer", Snippet: "ABC-123 voltage: 48 V DC. Rated current: 2 A. Weight: 1.25 kg."}}
	candidate := productWithAutomaticDescriptionParameters(product, evidence)
	parameters := services.ProductDescriptionParameters(candidate)
	if len(parameters) != 2 {
		t.Fatalf("unexpected parameters: %+v", parameters)
	}
	text := services.BuildAutomaticProductDescription("## Product overview\n\nABC-123.", candidate)
	if !strings.Contains(text, "| Supply voltage | 24 V DC |") || !strings.Contains(text, "2 A") || strings.Contains(text, "48 V") || strings.Contains(text, "1.25") {
		t.Fatalf("incorrect sourced parameters: %s", text)
	}
}
