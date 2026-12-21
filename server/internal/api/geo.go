package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

var geoClient = &http.Client{Timeout: 5 * time.Second}

func checkCoordVal(field string, v *float64, maxAbs float64) *apiError {
	if v == nil {
		return nil
	}
	if math.IsNaN(*v) || math.IsInf(*v, 0) || *v < -maxAbs || *v > maxAbs {
		return badField(field, "%s 범위 오류", field)
	}
	return nil
}

// geoReverse: GET /api/geo/reverse?lat&lng → {label}. Uses Kakao Local
// coord2address when KAKAO_REST_KEY is set; otherwise 404 so the UI falls
// back to coordinates.
func (s *Server) geoReverse(w http.ResponseWriter, r *http.Request) error {
	lat, err1 := strconv.ParseFloat(r.URL.Query().Get("lat"), 64)
	lng, err2 := strconv.ParseFloat(r.URL.Query().Get("lng"), 64)
	if err1 != nil {
		return badField("lat", "lat 형식 오류")
	}
	if err2 != nil {
		return badField("lng", "lng 형식 오류")
	}
	if err := checkCoordVal("lat", &lat, 90); err != nil {
		return err
	}
	if err := checkCoordVal("lng", &lng, 180); err != nil {
		return err
	}
	if s.cfg.KakaoKey == "" {
		return errf(http.StatusNotFound, "NOT_FOUND", "주소 변환이 설정되지 않았습니다")
	}
	label, err := kakaoLabel(r.Context(), s.cfg.KakaoKey, lat, lng)
	if err != nil {
		log.Printf("geoReverse: %v", err)
		return errf(http.StatusNotFound, "NOT_FOUND", "주소를 찾지 못했습니다")
	}
	if label == "" {
		return errf(http.StatusNotFound, "NOT_FOUND", "주소를 찾지 못했습니다")
	}
	writeJSON(w, http.StatusOK, map[string]string{"label": label})
	return nil
}

func kakaoLabel(ctx context.Context, key string, lat, lng float64) (string, error) {
	u := "https://dapi.kakao.com/v2/local/geo/coord2address.json?" + url.Values{
		"x": {strconv.FormatFloat(lng, 'f', 7, 64)},
		"y": {strconv.FormatFloat(lat, 'f', 7, 64)},
	}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "KakaoAK "+key)
	resp, err := geoClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("kakao HTTP %d", resp.StatusCode)
	}
	var out struct {
		Documents []struct {
			RoadAddress *struct {
				AddressName  string `json:"address_name"`
				BuildingName string `json:"building_name"`
			} `json:"road_address"`
			Address *struct {
				AddressName string `json:"address_name"`
			} `json:"address"`
		} `json:"documents"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	for _, d := range out.Documents {
		if d.RoadAddress != nil && d.RoadAddress.AddressName != "" {
			if d.RoadAddress.BuildingName != "" {
				return d.RoadAddress.AddressName + " (" + d.RoadAddress.BuildingName + ")", nil
			}
			return d.RoadAddress.AddressName, nil
		}
		if d.Address != nil && d.Address.AddressName != "" {
			return d.Address.AddressName, nil
		}
	}
	return "", nil
}
