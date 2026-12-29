from manim import *
import math

config.pixel_width = 1920
config.pixel_height = 1080
config.frame_width = 16
config.frame_height = 9
config.background_color = "#141618"


class DevloerMathLongScene(ThreeDScene):
    """Multi-chapter 16:9 (~10-minute / 600s) 3D + 2D chalkboard deep dive for @DevloerMath."""

    def construct(self):
        # ── Chapter 1: 3D Chalkboard Intro & Damped Ripple Surface (110s) ──
        self.set_camera_orientation(phi=68 * DEGREES, theta=-45 * DEGREES)

        title = Text("3D Wave Interference & Fourier Damping", font_size=40, color="#F4F1DE").to_edge(UP, buff=0.45)
        subtitle = Text("A 10-Minute Visual Chalkboard Deep Dive", font_size=24, color="#A3B18A").next_to(title, DOWN, buff=0.18)
        formula_3d = MathTex(
            r"z(x,y) = e^{-0.22\sqrt{x^2+y^2}} \cos\!\left(2.2\sqrt{x^2+y^2}\right)",
            font_size=34,
            color="#4ECDC4",
        ).to_corner(DL, buff=0.45)

        self.add_fixed_in_frame_mobjects(title, subtitle, formula_3d)
        self.play(Write(title), run_time=4.0)
        self.play(FadeIn(subtitle), Write(formula_3d), run_time=5.0)

        axes_3d = ThreeDAxes(
            x_range=[-4.5, 4.5, 1],
            y_range=[-4.5, 4.5, 1],
            z_range=[-1.5, 1.5, 0.5],
            x_length=7.5,
            y_length=7.5,
            z_length=3.2,
            axis_config={"stroke_color": "#D8DEE9", "stroke_width": 2.0},
        )
        surface = Surface(
            lambda u, v: axes_3d.c2p(
                u,
                v,
                1.15 * math.exp(-0.22 * math.hypot(u, v)) * math.cos(2.2 * math.hypot(u, v)),
            ),
            u_range=[-4.0, 4.0],
            v_range=[-4.0, 4.0],
            resolution=(36, 36),
            fill_opacity=0.82,
            checkerboard_colors=["#4ECDC4", "#264653"],
            stroke_color="#A3B18A",
            stroke_width=0.6,
        )

        self.play(Create(axes_3d), run_time=5.0)
        self.play(Create(surface), run_time=12.0)
        self.begin_ambient_camera_rotation(rate=0.14)
        self.wait(65.0)

        # 3D Parametric Spiral Trajectory on the surface
        helix_3d = ParametricFunction(
            lambda t: axes_3d.c2p(
                0.35 * t * math.cos(2.5 * t),
                0.35 * t * math.sin(2.5 * t),
                1.15 * math.exp(-0.22 * 0.35 * t) * math.cos(2.2 * 0.35 * t) + 0.06,
            ),
            t_range=[0, 10.5],
            color="#E9C46A",
            stroke_width=4.5,
        )
        self.play(Create(helix_3d), run_time=18.0)
        self.wait(45.0)
        self.stop_ambient_camera_rotation()

        self.play(
            FadeOut(surface),
            FadeOut(helix_3d),
            FadeOut(axes_3d),
            FadeOut(subtitle),
            FadeOut(formula_3d),
            run_time=6.0,
        )

        # ── Chapter 2: Transition to 2D Cross-Section & Fourier Harmonics (150s) ──
        self.set_camera_orientation(phi=0 * DEGREES, theta=-90 * DEGREES)
        plane = NumberPlane(
            x_range=[-8, 8, 1],
            y_range=[-4.5, 4.5, 1],
            background_line_style={"stroke_color": "#2E343B", "stroke_width": 1.4, "stroke_opacity": 0.48},
            axis_config={"stroke_color": "#E6E8E6", "stroke_width": 2.0},
        )
        formula_f = MathTex(
            r"f_N(x) = e^{-0.18|x|} \sum_{k=1}^{N} \frac{\sin((2k-1)x)}{2k-1}",
            font_size=36,
            color="#4ECDC4",
        ).to_corner(UR, buff=0.45)

        self.add_fixed_in_frame_mobjects(formula_f)
        self.play(
            FadeIn(plane),
            title.animate.scale(0.75).to_corner(UL, buff=0.45),
            Write(formula_f),
            run_time=6.0,
        )

        axes_2d = Axes(
            x_range=[-6.5, 6.5, 1],
            y_range=[-1.8, 1.8, 0.5],
            x_length=13.2,
            y_length=5.6,
            axis_config={"stroke_color": "#D8DEE9", "stroke_width": 2.4},
        ).move_to(DOWN * 0.3)
        self.play(Create(axes_2d), run_time=5.0)

        def partial_sum(x, n_terms):
            total = 0.0
            for k in range(1, n_terms + 1):
                m = 2 * k - 1
                total += math.sin(m * x) / m
            return (4.0 / math.pi) * total

        prev_curve = None
        for n_terms, col, wait_sec in [
            (1, "#8D99AE", 18.0),
            (3, "#A3B18A", 20.0),
            (7, "#E9C46A", 24.0),
            (15, "#4ECDC4", 26.0),
            (25, "#F4F1DE", 23.0),
        ]:
            lbl = Text(f"Fourier Harmonics N = {n_terms}", font_size=26, color=col).to_edge(DOWN, buff=0.45)
            self.add_fixed_in_frame_mobjects(lbl)
            curve = axes_2d.plot(lambda x, n=n_terms: partial_sum(x, n), x_range=[-6.2, 6.2], color=col, stroke_width=4)
            if prev_curve is None:
                self.play(Create(curve), FadeIn(lbl), run_time=6.0)
                prev_curve = curve
            else:
                self.play(Transform(prev_curve, curve), FadeIn(lbl), run_time=5.0)
            self.wait(wait_sec)
            self.play(FadeOut(lbl), run_time=1.0)

        # ── Chapter 3: Mid-Video Engagement Reminder + Exponential Envelope (130s) ──
        mid_cta = Text("Enjoying the math? Hit LIKE, COMMENT & SUBSCRIBE!", font_size=26, color="#E9C46A").to_edge(DOWN, buff=0.45)
        self.add_fixed_in_frame_mobjects(mid_cta)
        self.play(FadeIn(mid_cta), run_time=2.5)
        self.wait(12.5)
        self.play(FadeOut(mid_cta), run_time=2.0)

        env_up = DashedVMobject(
            axes_2d.plot(lambda x: 1.35 * math.exp(-0.18 * abs(x)), x_range=[-6.2, 6.2], color="#A3B18A", stroke_width=2.8),
            num_dashes=48,
        )
        env_lo = DashedVMobject(
            axes_2d.plot(lambda x: -1.35 * math.exp(-0.18 * abs(x)), x_range=[-6.2, 6.2], color="#A3B18A", stroke_width=2.8),
            num_dashes=48,
        )
        damped_curve = axes_2d.plot(
            lambda x: math.exp(-0.18 * abs(x)) * partial_sum(x, 25),
            x_range=[-6.2, 6.2],
            color="#4ECDC4",
            stroke_width=5,
        )
        env_txt = Text("Exponential Decay Envelope: e^(-0.18|x|)", font_size=26, color="#F4F1DE").to_edge(DOWN, buff=0.45)
        self.add_fixed_in_frame_mobjects(env_txt)
        self.play(Create(env_up), Create(env_lo), FadeIn(env_txt), run_time=10.0)
        self.wait(45.0)
        self.play(Transform(prev_curve, damped_curve), run_time=12.0)
        self.wait(90.0)
        self.play(FadeOut(env_txt), run_time=3.0)

        # ── Chapter 4: Tangent Derivative Explorer (140s) ──
        def f_damped(x):
            return math.exp(-0.18 * abs(x)) * partial_sum(x, 25)

        def df_damped(x):
            h = 1e-3
            return (f_damped(x + h) - f_damped(x - h)) / (2.0 * h)

        tracker = ValueTracker(-5.5)
        dot = always_redraw(lambda: Dot(axes_2d.c2p(tracker.get_value(), f_damped(tracker.get_value())), radius=0.11, color="#F4F1DE"))
        tangent = always_redraw(
            lambda: Line(
                axes_2d.c2p(tracker.get_value() - 0.85, f_damped(tracker.get_value()) - df_damped(tracker.get_value()) * 0.85),
                axes_2d.c2p(tracker.get_value() + 0.85, f_damped(tracker.get_value()) + df_damped(tracker.get_value()) * 0.85),
                color="#E9C46A",
                stroke_width=3.2,
            )
        )
        slope_txt = always_redraw(
            lambda: Text(
                f"x = {tracker.get_value():+.2f}   |   dy/dx = {df_damped(tracker.get_value()):+.2f}",
                font_size=26,
                color="#E9C46A",
            ).to_edge(DOWN, buff=0.45)
        )
        self.add_fixed_in_frame_mobjects(slope_txt)
        self.play(FadeIn(dot), Create(tangent), FadeIn(slope_txt), run_time=4.0)
        self.play(tracker.animate.set_value(0.0), run_time=75.0, rate_func=smooth)
        self.wait(25.0)
        self.play(tracker.animate.set_value(5.5), run_time=75.0, rate_func=smooth)
        self.play(FadeOut(tangent), FadeOut(dot), FadeOut(slope_txt), run_time=4.0)

        # ── Chapter 5: Finale, Like / Comment / Subscribe + Heart ❤️ (70s) ──
        like_pill = RoundedRectangle(width=2.6, height=0.75, corner_radius=0.37, color="#4ECDC4", stroke_width=3)
        like_txt = Text("LIKE", font_size=24, color="#F4F1DE").move_to(like_pill)
        comm_pill = RoundedRectangle(width=2.9, height=0.75, corner_radius=0.37, color="#A3B18A", stroke_width=3)
        comm_txt = Text("COMMENT", font_size=24, color="#F4F1DE").move_to(comm_pill)
        sub_pill = RoundedRectangle(width=3.2, height=0.82, corner_radius=0.41, color="#E63946", fill_color="#E63946", fill_opacity=0.25, stroke_width=3.5)
        sub_txt = Text("SUBSCRIBE", font_size=24, color="#F4F1DE").move_to(sub_pill)
        heart_pts = [
            [0.025 * (16 * (math.sin(t) ** 3)), 0.025 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)), 0]
            for t in [i * 2 * math.pi / 60 for i in range(61)]
        ]
        heart = Polygon(*heart_pts, color="#FF4D6D", fill_color="#FF4D6D", fill_opacity=0.95, stroke_width=2.5).next_to(sub_pill, RIGHT, buff=0.25)

        cta_row = VGroup(VGroup(like_pill, like_txt), VGroup(comm_pill, comm_txt), VGroup(sub_pill, sub_txt, heart)).arrange(RIGHT, buff=0.45).to_edge(DOWN, buff=0.45)
        self.add_fixed_in_frame_mobjects(cta_row)
        self.play(FadeIn(cta_row), run_time=4.0)
        for _ in range(4):
            self.play(heart.animate.scale(1.18), run_time=1.0, rate_func=there_and_back)
            self.wait(4.0)
        self.wait(46.0)
